document.addEventListener("DOMContentLoaded", () => {
    const container = document.getElementById("calendar-container");
    const streamContainer = document.getElementById("log-stream");

    if (!container) return;

    const monthNames = [
        "January", "February", "March", "April", "May", "June",
        "July", "August", "September", "October", "November", "December"
    ];
    const shortMonthNames = [
        "Jan", "Feb", "Mar", "Apr", "May", "Jun",
        "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"
    ];
    const shortWeekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

    const now = new Date();
    const todayYear = now.getFullYear();
    const todayMonth = now.getMonth();
    const todayDay = now.getDate();
    const todayStr = formatDateISO(todayYear, todayMonth, todayDay);

    const entryByDate = new Map();
    if (typeof logEntries !== "undefined" && Array.isArray(logEntries)) {
        logEntries.forEach((entry) => {
            entryByDate.set(entry.date, entry);
        });
    }

    function formatDateISO(year, month, day) {
        return `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    }

    function formatMonthISO(year, month) {
        return `${year}-${String(month + 1).padStart(2, "0")}`;
    }

    function parseDateISO(dateStr) {
        const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr || "");
        if (!match) return null;
        return {
            year: Number(match[1]),
            month: Number(match[2]) - 1,
            day: Number(match[3])
        };
    }

    function formatHumanDate(dateStr) {
        const parsed = parseDateISO(dateStr);
        if (!parsed) return { label: dateStr, weekday: "" };
        const d = new Date(parsed.year, parsed.month, parsed.day);
        const dayStr = String(parsed.day).padStart(2, "0");
        return {
            label: `${shortMonthNames[parsed.month]} ${dayStr}, ${parsed.year}`,
            weekday: shortWeekdays[d.getDay()]
        };
    }

    let currentYear = todayYear;
    let currentMonth = todayMonth;
    let activeDateStr = null;

    // Detect single log page date
    const singleCard = !streamContainer ? document.querySelector(".log-card-single[data-date]") : null;
    if (singleCard) {
        const parsed = parseDateISO(singleCard.dataset.date);
        if (parsed) {
            currentYear = parsed.year;
            currentMonth = parsed.month;
            activeDateStr = singleCard.dataset.date;
        }
    }

    // Cache initial SSR stream cards and detect the actual build-time SSR month
    const cardCache = new Map(); // "YYYY-MM-DD" -> normalized stream <article> HTML
    let ssrMonthKey = null;
    if (streamContainer) {
        const ssrCards = streamContainer.querySelectorAll(".log-card[data-date]");
        ssrCards.forEach((card) => {
            const dateKey = card.dataset.date;
            if (!ssrMonthKey && dateKey) {
                ssrMonthKey = dateKey.slice(0, 7);
            }
            const clone = card.cloneNode(true);
            clone.classList.remove("highlight-log");
            cardCache.set(dateKey, clone.outerHTML);
        });
    }

    // Detect ?month=YYYY-MM or #log-YYYY-MM-DD on homepage stream
    let initialLoadTargetDate = null;
    let needsInitialStreamLoad = false;
    if (streamContainer) {
        const params = new URLSearchParams(window.location.search);
        const monthParam = params.get("month");
        const hashMatch = /^#log-(\d{4}-\d{2}-\d{2})$/.exec(window.location.hash);

        if (hashMatch) {
            const parsed = parseDateISO(hashMatch[1]);
            if (parsed) {
                currentYear = parsed.year;
                currentMonth = parsed.month;
                activeDateStr = hashMatch[1];
                initialLoadTargetDate = hashMatch[1];
            }
        } else if (monthParam && /^\d{4}-\d{2}$/.test(monthParam)) {
            const [y, m] = monthParam.split("-").map(Number);
            if (m >= 1 && m <= 12) {
                currentYear = y;
                currentMonth = m - 1;
            }
        }

        const desiredMonthKey = formatMonthISO(currentYear, currentMonth);
        const hasDesiredLogs = typeof logMap !== "undefined" &&
            Object.keys(logMap).some((d) => d.startsWith(desiredMonthKey));
        if (ssrMonthKey !== desiredMonthKey && (ssrMonthKey !== null || hasDesiredLogs)) {
            needsInitialStreamLoad = true;
        }
    }

    let activeMonthKey = ssrMonthKey || formatMonthISO(currentYear, currentMonth);
    let activeFetchController = null;

    // Normalize a fetched single-page .log-card into the stream card format
    function normalizeFetchedCard(doc, dateStr, url) {
        const sourceCard = doc.querySelector(".log-card") || doc.querySelector("article");
        const bodyEl = sourceCard
            ? sourceCard.querySelector(".log-body")
            : (doc.querySelector(".content-area") || doc.querySelector("main") || doc.body);

        const entryMeta = entryByDate.get(dateStr);
        const pageTitleEl = sourceCard ? sourceCard.querySelector(".log-page-title, .log-title, .log-subtitle") : null;
        const rawTitle = (entryMeta && entryMeta.title) || (pageTitleEl ? pageTitleEl.textContent.trim() : "");
        const title = rawTitle && rawTitle !== dateStr ? rawTitle : "";

        const { label, weekday } = formatHumanDate(dateStr);

        const article = document.createElement("article");
        article.className = "log-card";
        article.id = `log-${dateStr}`;
        article.dataset.date = dateStr;

        const header = document.createElement("header");
        header.className = "log-header";

        const meta = document.createElement("div");
        meta.className = "log-meta";

        const dateLink = document.createElement("a");
        dateLink.href = url;
        dateLink.className = "log-date-link";

        const timeEl = document.createElement("time");
        timeEl.className = "log-date";
        timeEl.setAttribute("datetime", dateStr);
        timeEl.textContent = label;

        const weekdayEl = document.createElement("span");
        weekdayEl.className = "log-weekday";
        weekdayEl.textContent = weekday;

        dateLink.append(timeEl, weekdayEl);
        meta.appendChild(dateLink);

        if (title) {
            const sep = document.createElement("span");
            sep.className = "log-meta-sep";
            sep.setAttribute("aria-hidden", "true");
            sep.textContent = "·";

            const titleLink = document.createElement("a");
            titleLink.href = url;
            titleLink.className = "log-title";
            titleLink.textContent = title;

            meta.append(sep, titleLink);
        }

        header.appendChild(meta);

        const body = document.createElement("div");
        body.className = "log-body";
        body.innerHTML = bodyEl ? bodyEl.innerHTML : "";

        article.append(header, body);
        return article.outerHTML;
    }

    async function fetchLogCard(dateStr, url, signal) {
        if (cardCache.has(dateStr)) {
            return cardCache.get(dateStr);
        }

        try {
            const response = await fetch(url, { signal });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);

            const htmlText = await response.text();
            const doc = new DOMParser().parseFromString(htmlText, "text/html");
            const cardHTML = normalizeFetchedCard(doc, dateStr, url);

            cardCache.set(dateStr, cardHTML);
            return cardHTML;
        } catch (err) {
            if (err && err.name === "AbortError") return null;
            console.error(`Failed to fetch log for ${dateStr} at ${url}:`, err);
            return null;
        }
    }

    async function mapWithConcurrency(items, limit, fn) {
        const results = new Array(items.length);
        let nextIndex = 0;

        async function worker() {
            while (nextIndex < items.length) {
                const idx = nextIndex++;
                results[idx] = await fn(items[idx], idx);
            }
        }

        const workers = [];
        const count = Math.min(limit, items.length);
        for (let i = 0; i < count; i++) {
            workers.push(worker());
        }
        await Promise.all(workers);
        return results;
    }

    function syncUrl(year, month, targetDateStr = null) {
        if (!streamContainer || !window.history || !window.history.replaceState) return;
        const monthKey = formatMonthISO(year, month);
        const isCurrentMonth = monthKey === formatMonthISO(todayYear, todayMonth);
        let nextUrl = isCurrentMonth ? "/" : `/?month=${monthKey}`;
        if (targetDateStr) {
            nextUrl += `#log-${targetDateStr}`;
        }
        window.history.replaceState(null, "", nextUrl);
    }

    function highlightAndScrollTo(dateStr) {
        const targetElement = document.getElementById(`log-${dateStr}`);
        if (!targetElement) return;
        targetElement.scrollIntoView({ behavior: "smooth", block: "start" });
        targetElement.classList.remove("highlight-log");
        void targetElement.offsetWidth; // trigger reflow for repeat clicks
        targetElement.classList.add("highlight-log");
        setTimeout(() => targetElement.classList.remove("highlight-log"), 1600);
    }

    async function displayMonthLogs(year, month, targetDateStr = null) {
        if (!streamContainer) return;

        const monthKey = formatMonthISO(year, month);
        const alreadyDisplayed =
            activeMonthKey === monthKey &&
            streamContainer.querySelectorAll(".log-card[data-date]").length > 0 &&
            (!targetDateStr || Boolean(document.getElementById(`log-${targetDateStr}`)));

        if (alreadyDisplayed) {
            syncUrl(year, month, targetDateStr);
            if (targetDateStr) {
                highlightAndScrollTo(targetDateStr);
            } else {
                window.scrollTo({ top: 0, behavior: "smooth" });
            }
            return;
        }

        if (activeFetchController) {
            activeFetchController.abort();
        }
        const controller = new AbortController();
        activeFetchController = controller;

        activeMonthKey = monthKey;
        syncUrl(year, month, targetDateStr);

        const matchingDates = typeof logMap !== "undefined"
            ? Object.keys(logMap).filter((date) => date.startsWith(monthKey)).sort().reverse()
            : [];

        if (matchingDates.length === 0) {
            streamContainer.classList.remove("is-loading");
            streamContainer.innerHTML = `
                <div class="log-card empty-state" id="no-logs-msg">
                    <p class="empty-state-title">No logs for ${monthNames[month]} ${year}.</p>
                    <p class="empty-state-sub">Choose a highlighted date on the calendar or browse the <a href="/logs/">archive</a>.</p>
                </div>`;
            return;
        }

        const uncached = matchingDates.filter((d) => !cardCache.has(d));
        if (uncached.length > 0) {
            streamContainer.classList.add("is-loading");
        }

        const cardHTMLs = await mapWithConcurrency(
            matchingDates,
            6,
            (dateStr) => fetchLogCard(dateStr, logMap[dateStr], controller.signal)
        );

        if (controller.signal.aborted || activeMonthKey !== monthKey) return;

        streamContainer.classList.remove("is-loading");
        const validCards = cardHTMLs.filter(Boolean);

        if (validCards.length === 0) {
            streamContainer.innerHTML = `
                <div class="log-card empty-state" id="no-logs-msg">
                    <p class="empty-state-title">Unable to load logs for ${monthNames[month]} ${year}.</p>
                    <p class="empty-state-sub">Please try again or browse the <a href="/logs/">archive</a>.</p>
                </div>`;
            return;
        }

        streamContainer.innerHTML = validCards.join("");

        // Re-run KaTeX math, Mermaid diagrams, and code copy buttons on injected cards
        if (typeof window.enhanceLogContent === "function") {
            await window.enhanceLogContent(streamContainer);
        }

        if (targetDateStr) {
            highlightAndScrollTo(targetDateStr);
        } else {
            window.scrollTo({ top: 0, behavior: "smooth" });
        }
    }

    function createChevronSVG(direction) {
        const points = direction === "left" ? "15 18 9 12 15 6" : "9 18 15 12 9 6";
        return `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="${points}"></polyline></svg>`;
    }

    function jumpToToday() {
        if (!streamContainer) {
            window.location.href = "/";
            return;
        }
        currentYear = todayYear;
        currentMonth = todayMonth;
        activeDateStr = typeof logMap !== "undefined" && logMap[todayStr] ? todayStr : null;
        renderCalendar(currentYear, currentMonth);
        displayMonthLogs(currentYear, currentMonth, activeDateStr);
        if (typeof window.closeMobileDrawer === "function") {
            window.closeMobileDrawer();
        }
    }

    function renderCalendar(year, month) {
        container.innerHTML = "";

        const header = document.createElement("div");
        header.className = "calendar-header";

        const titleGroup = document.createElement("div");
        titleGroup.className = "calendar-title-group";

        const title = document.createElement("span");
        title.className = "calendar-month-label";
        title.textContent = `${monthNames[month]} ${year}`;
        titleGroup.appendChild(title);

        const isViewingCurrentMonth = year === todayYear && month === todayMonth;
        if (!isViewingCurrentMonth || !streamContainer) {
            const todayBtn = document.createElement("button");
            todayBtn.type = "button";
            todayBtn.className = "calendar-today-btn";
            todayBtn.textContent = "Today";
            todayBtn.title = "Jump to today (T)";
            todayBtn.addEventListener("click", jumpToToday);
            titleGroup.appendChild(todayBtn);
        }

        const navGroup = document.createElement("div");
        navGroup.className = "calendar-nav-group";

        const prevBtn = document.createElement("button");
        prevBtn.type = "button";
        prevBtn.className = "calendar-nav-btn";
        prevBtn.setAttribute("aria-label", "Previous month");
        prevBtn.innerHTML = createChevronSVG("left");
        prevBtn.addEventListener("click", () => {
            if (currentMonth === 0) {
                currentMonth = 11;
                currentYear -= 1;
            } else {
                currentMonth -= 1;
            }
            activeDateStr = null;
            update();
        });

        const nextBtn = document.createElement("button");
        nextBtn.type = "button";
        nextBtn.className = "calendar-nav-btn";
        nextBtn.setAttribute("aria-label", "Next month");
        nextBtn.innerHTML = createChevronSVG("right");
        nextBtn.addEventListener("click", () => {
            if (currentMonth === 11) {
                currentMonth = 0;
                currentYear += 1;
            } else {
                currentMonth += 1;
            }
            activeDateStr = null;
            update();
        });

        navGroup.append(prevBtn, nextBtn);
        header.append(titleGroup, navGroup);
        container.appendChild(header);

        const grid = document.createElement("div");
        grid.className = "calendar-grid";
        grid.setAttribute("role", "grid");

        ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].forEach((day) => {
            const dayHeader = document.createElement("div");
            dayHeader.className = "day-header";
            dayHeader.textContent = day;
            grid.appendChild(dayHeader);
        });

        const firstDayIndex = new Date(year, month, 1).getDay();
        const totalDays = new Date(year, month + 1, 0).getDate();

        for (let i = 0; i < firstDayIndex; i++) {
            const emptyCell = document.createElement("div");
            emptyCell.className = "calendar-cell empty";
            grid.appendChild(emptyCell);
        }

        for (let day = 1; day <= totalDays; day++) {
            const dateStr = formatDateISO(year, month, day);
            const hasLog = typeof logMap !== "undefined" && Boolean(logMap[dateStr]);
            const isToday = dateStr === todayStr;
            const isActive = dateStr === activeDateStr;

            const cell = hasLog ? document.createElement("button") : document.createElement("span");
            if (hasLog) cell.type = "button";
            cell.className = "calendar-cell";
            cell.textContent = day;

            if (isToday) cell.classList.add("is-today");
            if (isActive) {
                cell.classList.add("is-active");
                cell.setAttribute("aria-current", "date");
            }

            if (hasLog) {
                cell.classList.add("has-log");
                const entry = entryByDate.get(dateStr);
                const { label } = formatHumanDate(dateStr);
                const tooltip = entry && entry.title && entry.title !== dateStr
                    ? `${label} — ${entry.title}`
                    : label;
                cell.title = tooltip;
                cell.setAttribute("aria-label", tooltip);

                cell.addEventListener("click", () => {
                    if (streamContainer) {
                        activeDateStr = dateStr;
                        renderCalendar(year, month);
                        displayMonthLogs(year, month, dateStr);
                        if (typeof window.closeMobileDrawer === "function") {
                            window.closeMobileDrawer();
                        }
                    } else {
                        window.location.href = logMap[dateStr];
                    }
                });
            } else {
                cell.classList.add("no-log");
                if (isToday) cell.title = "Today";
            }

            grid.appendChild(cell);
        }

        container.appendChild(grid);
    }

    function update() {
        renderCalendar(currentYear, currentMonth);
        displayMonthLogs(currentYear, currentMonth);
    }

    // Keyboard shortcuts: T -> Today, Left/Right arrows on single log page
    document.addEventListener("keydown", (e) => {
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        const tag = (e.target && e.target.tagName) || "";
        if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (e.target && e.target.isContentEditable)) {
            return;
        }
        const searchModal = document.getElementById("search-modal");
        if (searchModal && !searchModal.hidden) return;

        if (e.key.toLowerCase() === "t") {
            e.preventDefault();
            jumpToToday();
            return;
        }

        if (!streamContainer) {
            if (e.key === "ArrowLeft") {
                const prevLink = document.getElementById("nav-prev-log");
                if (prevLink) {
                    e.preventDefault();
                    window.location.href = prevLink.href;
                }
            } else if (e.key === "ArrowRight") {
                const nextLink = document.getElementById("nav-next-log");
                if (nextLink) {
                    e.preventDefault();
                    window.location.href = nextLink.href;
                }
            }
        }
    });

    // Initial render
    renderCalendar(currentYear, currentMonth);
    if (needsInitialStreamLoad) {
        displayMonthLogs(currentYear, currentMonth, initialLoadTargetDate);
    } else if (initialLoadTargetDate) {
        highlightAndScrollTo(initialLoadTargetDate);
    }
});
