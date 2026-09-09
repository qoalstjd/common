// =========================
// URL 파라미터 관리
// =========================
const paramManager = {
    /**
     * URL 파라미터 추가/수정
     * @@ add({ linkcd: 'string' })
     */
    add(obj) {
        const url = new URL(location.href);
        const p = url.searchParams;
        Object.entries(obj).forEach(([k, v]) => p.set(k, v));
        history.replaceState({ ...history.state, ...obj }, "", url);
    },
    /**
     * 특정 파라미터 제거
     * @@ remove("page")
     */
    remove(key) {
        const url = new URL(location.href);
        url.searchParams.delete(key);
        const nextState = { ...history.state };
        delete nextState[key];
        history.replaceState(nextState, "", url);
    },
    /**
     * 모든 파라미터 객체로 반환
     * @@ getAll() → { page: "2", sort: "new" }
     */
    getAll() {
        const p = new URL(location.href).searchParams;
        const obj = {};
        p.forEach((v, k) => (obj[k] = v));
        return obj;
    },
    /**
     * 단일 파라미터 조회
     * @@ get("page") → "2"
     */
    get(key) {
        return new URL(location.href).searchParams.get(key);
    },
};
// =========================
// localStorage 캐시 관리
// =========================
const cacheManager = {
    defaultTTL: 3600 * 1000, // 1시간
    get prefix() {
        return `${window.rootDir || "app"}_cache_`;
    },
    _getKey(key) {
        return this.prefix + key;
    },
    /**
     * 캐시 저장
     * @@ set("list", data)
     * @@ set("theme", "dark", { persist: true })
     * @@ set("api", data, { ttl: 5000 })
     */
    set(key, data, { persist = false, ttl } = {}) {
        try {
            localStorage.setItem(
                this._getKey(key),
                JSON.stringify({
                    data,
                    persist,
                    ttl: persist ? null : ttl ?? this.defaultTTL,
                    timestamp: persist ? null : Date.now(),
                })
            );
        } catch (e) {
            console.error("Cache set 에러:", e);
        }
    },
    /**
     * 캐시 조회 (없거나 만료됐으면 null)
     * @@ get("list")
     */
    get(key) {
        try {
            const cached = localStorage.getItem(this._getKey(key));
            if (!cached) return null;
            const { data, persist, ttl, timestamp } = JSON.parse(cached);
            if (!persist && ttl && timestamp && Date.now() - timestamp > ttl) {
                this.remove(key);
                return null;
            }
            return data;
        } catch (e) {
            console.error("Cache get 에러:", e);
            this.remove(key);
            return null;
        }
    },
    /**
     * 캐시 제거
     * @@ remove("list")
     */
    remove(key) {
        localStorage.removeItem(this._getKey(key));
    },
    /** prefix 기준 전체 캐시 제거 */
    clear() {
        const prefix = this.prefix;
        Object.keys(localStorage)
            .filter((k) => k.startsWith(prefix))
            .forEach((k) => localStorage.removeItem(k));
    },
    /**
     * prefix 기준으로 만료된(persist 아니고 ttl 지난) 항목만 정리.
     * fetchManager로 쌓이는 캐시가 무한정 늘어나는 것을 막기 위해 로드 시 한 번 호출됨.
     */
    cleanupExpired() {
        const prefix = this.prefix;
        const now = Date.now();
        Object.keys(localStorage)
            .filter((k) => k.startsWith(prefix))
            .forEach((k) => {
                try {
                    const { persist, ttl, timestamp } = JSON.parse(localStorage.getItem(k));
                    if (!persist && ttl && timestamp && now - timestamp > ttl) {
                        localStorage.removeItem(k);
                    }
                } catch {
                    localStorage.removeItem(k); // 파싱 안 되는 손상된 항목도 정리
                }
            });
    },
};
// =========================
// fetch + cache 래퍼
// =========================
const fetchManager = {
    /**
     * GET 요청 (자동 캐싱)
     * @@ get(url)
     * @@ get(url, { parse: "text" })
     */
    async get(url, options = {}) {
        const { parse = "json", caching = true, ...fetchOptions } = options;
        // parse 타입별로 캐시를 분리 (같은 url을 json/text/blob 등 다르게 파싱해도 서로 섞이지 않도록)
        const cacheKey = `${parse}:${url}`;
        // blob/arrayBuffer는 JSON으로 직렬화할 수 없어 캐싱 대상에서 제외
        const cacheable = parse === "json" || parse === "text";

        try {
            if (caching && cacheable) {
                const cached = cacheManager.get(cacheKey);
                if (cached !== null) return cached;
            }

            const res = await fetch(url, fetchOptions);
            if (!res.ok) throw new Error(res.status);

            let data;
            switch (parse) {
                case "text":
                    data = await res.text();
                    break;
                case "blob":
                    data = await res.blob();
                    break;
                case "arrayBuffer":
                    data = await res.arrayBuffer();
                    break;
                default:
                    data = await res.json();
            }

            if (caching && cacheable) {
                cacheManager.set(cacheKey, data);
            }
            return data;
        } catch (err) {
            console.error("fetchManager 에러:", err);
            return null;
        }
    },

    /**
     * fetch 캐시 제거
     * @@ clear(url)
     * @@ clear() // 전체
     */
    clear(url) {
        if (url) {
            ["json", "text", "blob", "arrayBuffer"].forEach((parse) => cacheManager.remove(`${parse}:${url}`));
        } else {
            cacheManager.clear();
        }
    },
};
// =========================
// 데이터 바인딩
// =========================
const bindData = (root, data) => {
    const tpl = (s) => s.replace(/{{(.*?)}}/g, (_, k) => data[k.trim()] ?? "");

    root.querySelectorAll("[data-bind]").forEach((el) => {
        el.dataset.bind.split(/\s+/).forEach((type) => {
            if (type === "txt") el.textContent = tpl(el.textContent);
            // 주의: html 바인딩은 이스케이프 없이 그대로 삽입되므로, 사용자 입력이 섞인 데이터는
            // 반드시 호출하는 쪽에서 이스케이프/새니타이즈 후 넘겨야 합니다 (XSS 방지).
            if (type === "html") el.innerHTML = tpl(el.innerHTML);
            if (type === "href") {
                const v = el.getAttribute("href");
                if (v) el.href = new URL(tpl(v), location.origin).href;
            }
            if (type === "src") {
                const v = el.dataset.src;
                if (!v) return;
                const value = tpl(v);
                const isAbs = /^(https?:)?\/\//.test(value);
                el.src = isAbs ? value : window.BASE + "/" + value.replace(/^\/?/, "");
            }
            if (type === "onerror") {
                const fallback = el.dataset.onerror;
                if (!fallback) return;
                el.onerror = () => {
                    el.onerror = null;
                    const value = tpl(fallback);
                    const isAbs = /^(https?:)?\/\//.test(value);
                    el.src = isAbs ? value : window.BASE + "/" + value.replace(/^\/?/, "");
                };
            }
        });
    });
};
const formatDate = (input = new Date(), format = "YYYY-MM-DD HH:mm:ss") => {
    let date;

    if (/^\d{8}$/.test(input)) {
        const s = String(input);
        date = new Date(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8));
    } else {
        date = input instanceof Date ? input : new Date(input);
    }

    if (!(date instanceof Date) || isNaN(date.getTime())) return "";

    const y = date.getFullYear();
    const m = date.getMonth() + 1;
    const d = date.getDate();
    const h = date.getHours();
    const mm = date.getMinutes();
    const ss = date.getSeconds();
    const wd = ["일", "월", "화", "수", "목", "금", "토"];
    const wdL = ["일요일", "월요일", "화요일", "수요일", "목요일", "금요일", "토요일"];

    return format.replace(
        /YYYY|YY|MM|M|DD|D|EEEE|E|HH|H|hh|h|mm|m|ss|s|A/g,
        (t) =>
            ({
                YYYY: y,
                YY: String(y).slice(2),
                MM: String(m).padStart(2, "0"),
                M: m,
                DD: String(d).padStart(2, "0"),
                D: d,
                E: wd[date.getDay()],
                EEEE: wdL[date.getDay()],
                HH: String(h).padStart(2, "0"),
                H: h,
                hh: String(h % 12 || 12).padStart(2, "0"),
                h: h % 12 || 12,
                mm: String(mm).padStart(2, "0"),
                m: mm,
                ss: String(ss).padStart(2, "0"),
                s: ss,
                A: h < 12 ? "AM" : "PM",
            }[t])
    );
};

window.paramManager = paramManager;
window.cacheManager = cacheManager;
window.fetchManager = fetchManager;
window.bindData = bindData;
window.formatDate = formatDate;

// 로드 시 만료된 캐시 항목만 정리 (전체 삭제는 필요할 때 cacheManager.clear()를 명시적으로 호출)
cacheManager.cleanupExpired();
