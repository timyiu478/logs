document.addEventListener("DOMContentLoaded", () => {
    const searchTriggers = document.querySelectorAll(".js-search-trigger");
    const searchModal = document.getElementById("search-modal");
    const searchInput = document.getElementById("search-input");
    const searchClear = document.getElementById("search-clear");
    const searchResults = document.getElementById("search-results");

    if (!searchModal || !searchInput || !searchResults) return;

    const shortMonths = [
        "Jan", "Feb", "Mar", "Apr", "May", "Jun",
        "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"
    ];

    const entryByDate = new Map();
    const recentEntries = [];
    if (typeof logEntries !== "undefined" && Array.isArray(logEntries)) {
        logEntries.forEach((entry) => {
            entryByDate.set(entry.date, entry);
        });
        recentEntries.push(...logEntries.slice(0, 5));
    }

    let selectedIndex = -1;
    let index = null;
    let indexLoadPromise = null;
    let searchDebounceTimer = null;
    let previousFocusEl = null;

    function loadScript(src) {
        return new Promise((resolve, reject) => {
            const s = document.createElement("script");
            s.src = src;
            s.onload = resolve;
            s.onerror = reject;
            document.head.appendChild(s);
        });
    }

    // Lazy-load the ~600KB search index + elasticlunr only when the user interacts with search
    function ensureSearchIndexLoaded() {
        if (index) return Promise.resolve(index);
        if (indexLoadPromise) return indexLoadPromise;

        const tasks = [];
        if (typeof window.elasticlunr === "undefined") {
            tasks.push(loadScript("/elasticlunr.min.js"));
        }
        if (typeof window.searchIndex === "undefined") {
            tasks.push(loadScript("/search_index.en.js"));
        }

        indexLoadPromise = Promise.all(tasks)
            .then(() => {
                if (window.searchIndex && typeof window.elasticlunr !== "undefined") {
                    index = window.elasticlunr.Index.load(window.searchIndex);
                }
                return index;
            })
            .catch((err) => {
                console.error("Failed to load search index:", err);
                indexLoadPromise = null;
                return null;
            });

        return indexLoadPromise;
    }

    function escapeHtml(str) {
        return String(str)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
    }

    function escapeRegExp(str) {
        return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    }

    function formatHumanDate(dateStr) {
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr || "");
        if (!m) return dateStr || "";
        return `${shortMonths[Number(m[2]) - 1]} ${m[3]}, ${m[1]}`;
    }

    function toRelativePath(rawUrl) {
        try {
            const parsed = new URL(rawUrl, window.location.origin);
            return parsed.pathname + parsed.hash;
        } catch (e) {
            return rawUrl;
        }
    }

    function extractDateFromUrl(url) {
        const match = /\/logs\/(\d{4}-\d{2}-\d{2})\/?/.exec(url || "");
        return match ? match[1] : "";
    }

    function buildContextualSnippet(body, terms) {
        const clean = String(body || "")
            .replace(/<[^>]+>/g, " ")
            .replace(/\s+/g, " ")
            .trim();

        if (!clean) return "";

        const lower = clean.toLowerCase();
        let bestPos = -1;
        for (const term of terms) {
            const idx = lower.indexOf(term.toLowerCase());
            if (idx !== -1 && (bestPos === -1 || idx < bestPos)) {
                bestPos = idx;
            }
        }

        const windowSize = 140;
        let start = 0;
        if (bestPos > 40) {
            start = Math.max(0, bestPos - 44);
            const spaceAfter = clean.indexOf(" ", start);
            if (spaceAfter !== -1 && spaceAfter < bestPos) {
                start = spaceAfter + 1;
            }
        }

        let end = Math.min(clean.length, start + windowSize);
        if (end < clean.length) {
            const lastSpace = clean.lastIndexOf(" ", end);
            if (lastSpace > start + 40) {
                end = lastSpace;
            }
        }

        let excerpt = clean.slice(start, end);
        if (start > 0) excerpt = "…" + excerpt;
        if (end < clean.length) excerpt = excerpt + "…";

        let safe = escapeHtml(excerpt);
        const validTerms = terms.filter((t) => t.length >= 2);
        if (validTerms.length > 0) {
            const pattern = new RegExp(`(${validTerms.map(escapeRegExp).join("|")})`, "gi");
            safe = safe.replace(pattern, "<mark>$1</mark>");
        }
        return safe;
    }

    function renderRecentLogs() {
        if (recentEntries.length === 0) {
            searchResults.innerHTML = `<div class="search-empty">Type to search across all logs…</div>`;
            selectedIndex = -1;
            return;
        }

        const itemsHtml = recentEntries.map((entry, i) => {
            const humanDate = formatHumanDate(entry.date);
            const title = entry.title && entry.title !== entry.date ? entry.title : humanDate;
            return `
                <a href="${escapeHtml(entry.path)}" class="search-item${i === 0 ? " selected" : ""}" role="option" data-index="${i}">
                    <div class="search-item-head">
                        <span class="search-title">${escapeHtml(title)}</span>
                        <span class="search-date">${escapeHtml(humanDate)}</span>
                    </div>
                </a>
            `;
        }).join("");

        searchResults.innerHTML = `<div class="search-section-label">Recent Logs</div>${itemsHtml}`;
        selectedIndex = 0;
    }

    function runSearch(rawQuery) {
        const query = rawQuery.trim();
        if (searchClear) searchClear.hidden = query.length === 0;

        if (query === "") {
            renderRecentLogs();
            return;
        }

        if (!index) {
            searchResults.innerHTML = `<div class="search-empty">Loading search index…</div>`;
            selectedIndex = -1;
            ensureSearchIndexLoaded().then((loaded) => {
                if (searchInput.value.trim() !== query) return;
                if (!loaded) {
                    searchResults.innerHTML = `<div class="search-empty">Search index is unavailable.</div>`;
                    return;
                }
                runSearch(searchInput.value);
            });
            return;
        }

        const terms = query.split(/\s+/).filter(Boolean);
        const useExpand = query.length >= 2;

        // Prefer tight AND matches first; fall back to OR if nothing matches all terms
        let results = index.search(query, {
            bool: "AND",
            expand: useExpand
        });

        if (results.length === 0 && terms.length > 1) {
            results = index.search(query, {
                bool: "OR",
                expand: useExpand
            });
        }

        // Filter out non-log index routes (/ and /logs/)
        const logResults = results.filter((r) => {
            const doc = index.documentStore.getDoc(r.ref);
            const rawUrl = (doc && (doc.permalink || doc.url || doc.id)) || r.ref;
            return Boolean(extractDateFromUrl(rawUrl));
        });

        if (logResults.length === 0) {
            searchResults.innerHTML = `<div class="search-empty">No logs matching “${escapeHtml(query)}”.</div>`;
            selectedIndex = -1;
            return;
        }

        const top = logResults.slice(0, 8);
        searchResults.innerHTML = top.map((r, i) => {
            const doc = index.documentStore.getDoc(r.ref) || {};
            const rawUrl = doc.permalink || doc.url || doc.id || r.ref;
            const path = toRelativePath(rawUrl);
            const dateStr = extractDateFromUrl(rawUrl);
            const humanDate = formatHumanDate(dateStr);
            const entry = entryByDate.get(dateStr);

            const rawTitle = (entry && entry.title) || doc.title || "";
            const displayTitle = rawTitle && rawTitle !== dateStr ? rawTitle : (humanDate || "Daily notes");
            const snippetHtml = buildContextualSnippet(doc.body || "", terms);

            return `
                <a href="${escapeHtml(path)}" class="search-item${i === 0 ? " selected" : ""}" role="option" data-index="${i}">
                    <div class="search-item-head">
                        <span class="search-title">${escapeHtml(displayTitle)}</span>
                        ${humanDate ? `<span class="search-date">${escapeHtml(humanDate)}</span>` : ""}
                    </div>
                    ${snippetHtml ? `<div class="search-snippet">${snippetHtml}</div>` : ""}
                </a>
            `;
        }).join("");

        selectedIndex = 0;
    }

    function openSearch() {
        if (typeof window.closeMobileDrawer === "function") {
            window.closeMobileDrawer();
        }
        previousFocusEl = document.activeElement;
        searchModal.hidden = false;
        document.body.classList.add("drawer-open");
        searchInput.value = "";
        if (searchClear) searchClear.hidden = true;
        renderRecentLogs();
        ensureSearchIndexLoaded();
        requestAnimationFrame(() => searchInput.focus());
    }

    function closeSearch() {
        clearTimeout(searchDebounceTimer);
        searchModal.hidden = true;
        document.body.classList.remove("drawer-open");
        if (previousFocusEl && typeof previousFocusEl.focus === "function") {
            previousFocusEl.focus();
            previousFocusEl = null;
        }
    }

    searchTriggers.forEach((btn) => {
        btn.addEventListener("click", openSearch);
        btn.addEventListener("pointerenter", ensureSearchIndexLoaded, { once: true, passive: true });
        btn.addEventListener("focus", ensureSearchIndexLoaded, { once: true });
    });

    if (searchClear) {
        searchClear.addEventListener("click", () => {
            searchInput.value = "";
            runSearch("");
            searchInput.focus();
        });
    }

    // Global shortcuts: Cmd/Ctrl + K, '/', and ESC
    document.addEventListener("keydown", (e) => {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
            e.preventDefault();
            if (!searchModal.hidden) {
                closeSearch();
            } else {
                openSearch();
            }
            return;
        }

        if (e.key === "Escape" && !searchModal.hidden) {
            e.preventDefault();
            closeSearch();
            return;
        }

        if (e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey && searchModal.hidden) {
            const tag = (e.target && e.target.tagName) || "";
            if (tag !== "INPUT" && tag !== "TEXTAREA" && tag !== "SELECT" && !(e.target && e.target.isContentEditable)) {
                e.preventDefault();
                openSearch();
            }
        }
    });

    // Close when clicking backdrop
    searchModal.addEventListener("click", (e) => {
        if (e.target === searchModal) {
            closeSearch();
        }
    });

    searchInput.addEventListener("input", function () {
        const val = this.value;
        clearTimeout(searchDebounceTimer);
        if (val.trim() === "") {
            runSearch("");
            return;
        }
        searchDebounceTimer = setTimeout(() => runSearch(val), 60);
    });

    // Mouse hover syncs active selection
    searchResults.addEventListener("mousemove", (e) => {
        const item = e.target.closest(".search-item[href]");
        if (!item) return;
        const idx = Number(item.dataset.index);
        if (!Number.isNaN(idx) && idx !== selectedIndex) {
            selectedIndex = idx;
            const items = searchResults.querySelectorAll(".search-item[href]");
            updateSelection(items, false);
        }
    });

    // Keyboard navigation (Arrow keys & Enter)
    searchInput.addEventListener("keydown", (e) => {
        const items = searchResults.querySelectorAll(".search-item[href]");
        if (items.length === 0) return;

        if (e.key === "ArrowDown") {
            e.preventDefault();
            selectedIndex = (selectedIndex + 1) % items.length;
            updateSelection(items, true);
        } else if (e.key === "ArrowUp") {
            e.preventDefault();
            selectedIndex = (selectedIndex - 1 + items.length) % items.length;
            updateSelection(items, true);
        } else if (e.key === "Enter" && selectedIndex >= 0 && items[selectedIndex]) {
            e.preventDefault();
            items[selectedIndex].click();
        }
    });

    function updateSelection(items, shouldScroll) {
        items.forEach((item, idx) => {
            if (idx === selectedIndex) {
                item.classList.add("selected");
                if (shouldScroll) {
                    item.scrollIntoView({ block: "nearest" });
                }
            } else {
                item.classList.remove("selected");
            }
        });
    }
});
