const STORAGE_KEY = "simple-timeline-events-v2";
const DATABASE_NAME = "simple-timeline-database";
const DATABASE_STORE = "timeline-data";
const DATABASE_RECORD_KEY = "events";
const POINT_LANE_STEP = 44;
const POINT_IMAGE_LANE_STEP = 104;
const RANGE_LANE_STEP = 28;
const RANGE_IMAGE_LANE_STEP = 82;
const COLORS = ["#1478ff", "#00a6a6", "#2dbd7f", "#5965e8", "#7658d8"];
const LEGACY_COLOR_MAP = {
  "#ff4f55": "#00a6a6",
  "#ff9418": "#5965e8",
};

const elements = {
  pageTrack: document.querySelector("#pageTrack"),
  showHistoryButton: document.querySelector("#showHistoryButton"),
  showCurrentButton: document.querySelector("#showCurrentButton"),
  addButton: document.querySelector("#addButton"),
  historyAddButton: document.querySelector("#historyAddButton"),
  exportButtons: [...document.querySelectorAll(".export-button")],
  emptyAddButton: document.querySelector("#emptyAddButton"),
  searchInput: document.querySelector("#searchInput"),
  searchResults: document.querySelector("#searchResults"),
  timeline: document.querySelector("#timeline"),
  emptyState: document.querySelector("#emptyState"),
  todayOverview: document.querySelector("#todayOverview"),
  recentOverview: document.querySelector("#recentOverview"),
  historySearchInput: document.querySelector("#historySearchInput"),
  historySearchResults: document.querySelector("#historySearchResults"),
  historyTimeline: document.querySelector("#historyTimeline"),
  historyEmptyState: document.querySelector("#historyEmptyState"),
  zoomControls: [...document.querySelectorAll(".zoom-controls")],
  editorPage: document.querySelector("#editorPage"),
  backButton: document.querySelector("#backButton"),
  eventForm: document.querySelector("#eventForm"),
  editingId: document.querySelector("#editingId"),
  eventDate: document.querySelector("#eventDate"),
  eventTime: document.querySelector("#eventTime"),
  eventEndDate: document.querySelector("#eventEndDate"),
  eventEndTime: document.querySelector("#eventEndTime"),
  eventTitle: document.querySelector("#eventTitle"),
  eventDetail: document.querySelector("#eventDetail"),
  imagePickerButton: document.querySelector("#imagePickerButton"),
  eventImages: document.querySelector("#eventImages"),
  imagePreviewList: document.querySelector("#imagePreviewList"),
  charCount: document.querySelector("#charCount"),
  cancelButton: document.querySelector("#cancelButton"),
  saveButton: document.querySelector("#saveButton"),
  exportDialog: document.querySelector("#exportDialog"),
  closeExportButton: document.querySelector("#closeExportButton"),
  exportModeButtons: [...document.querySelectorAll("[data-export-mode]")],
  exportSelects: document.querySelector(".export-selects"),
  exportYear: document.querySelector("#exportYear"),
  exportMonth: document.querySelector("#exportMonth"),
  exportMonthField: document.querySelector("#exportMonthField"),
  downloadSummaryButton: document.querySelector("#downloadSummaryButton"),
  toast: document.querySelector("#toast"),
  dateGroupTemplate: document.querySelector("#dateGroupTemplate"),
  eventTemplate: document.querySelector("#eventTemplate"),
};

let events = loadEvents();
let toastTimer;
let fitFrame;
let editorFitFrame;
let currentDateKey = localDateValue();
let dateRefreshTimer;
let sharedSearchKeyword = "";
let manualZoom = 1;
let editorImages = [];
let exportMode = "month";

function loadEvents() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (!Array.isArray(saved)) return [];
    return normalizeEvents(saved);
  } catch {
    return [];
  }
}

function normalizeEvents(sourceEvents) {
  return sourceEvents.map((event, index) => {
    const normalizedColor =
      LEGACY_COLOR_MAP[event.color?.toLowerCase()] ||
      event.color ||
      COLORS[index % COLORS.length];
    const startDate = event.startDate || event.date;
    const startTime = event.startTime || event.time;
    const endDate = event.endDate || startDate;
    const endTime = event.endTime || startTime;
    const images = Array.isArray(event.images)
      ? event.images
          .map((image, imageIndex) =>
            typeof image === "string"
              ? { id: `${event.id || index}-${imageIndex}`, data: image }
              : image,
          )
          .filter((image) => image?.data)
      : [];
    if (event.title) {
      return {
        ...event,
        startDate,
        startTime,
        endDate,
        endTime,
        images,
        color: normalizedColor,
      };
    }
    const migrated = splitLegacyDetail(event.detail || "");
    return {
      ...event,
      startDate,
      startTime,
      endDate,
      endTime,
      title: migrated.title,
      detail: migrated.detail,
      images,
      color: normalizedColor,
    };
  });
}

function saveEvents() {
  saveLightweightEvents(events);
  return writeDurableEvents(events);
}

function saveLightweightEvents(value) {
  const lightweightEvents = value.map(({ images, ...event }) => ({
    ...event,
    imageCount: images?.length || 0,
  }));
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(lightweightEvents));
  } catch {
    // IndexedDB remains the primary store when localStorage is full.
  }
}

function openTimelineDatabase() {
  return new Promise((resolve, reject) => {
    if (!("indexedDB" in window)) {
      reject(new Error("IndexedDB unavailable"));
      return;
    }

    const request = indexedDB.open(DATABASE_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(DATABASE_STORE)) {
        request.result.createObjectStore(DATABASE_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function writeDurableEvents(value) {
  try {
    const database = await openTimelineDatabase();
    await new Promise((resolve, reject) => {
      const transaction = database.transaction(DATABASE_STORE, "readwrite");
      transaction.objectStore(DATABASE_STORE).put(value, DATABASE_RECORD_KEY);
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
    });
    database.close();
  } catch {
    // localStorage remains the fallback on older embedded browsers.
  }
}

async function readDurableEvents() {
  try {
    const database = await openTimelineDatabase();
    const value = await new Promise((resolve, reject) => {
      const transaction = database.transaction(DATABASE_STORE, "readonly");
      const request = transaction.objectStore(DATABASE_STORE).get(DATABASE_RECORD_KEY);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    database.close();
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

async function initializeDurableStorage() {
  try {
    if (navigator.storage?.persist) await navigator.storage.persist();
  } catch {
    // Some mobile webviews do not expose persistent-storage requests.
  }

  const durableEvents = await readDurableEvents();
  if (durableEvents.length) {
    events = normalizeEvents(durableEvents);
    saveLightweightEvents(events);
    renderTimeline();
    return;
  }

  if (events.length) await writeDurableEvents(events);
}

function localDateValue(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function currentTimeValue() {
  const date = new Date();
  const hours = String(date.getHours()).padStart(2, "0");
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${hours}:${minutes}`;
}

function eventTimestamp(event) {
  return `${event.startDate}T${event.startTime}`;
}

function eventEndTimestamp(event) {
  return `${event.endDate}T${event.endTime}`;
}

function isRangeEvent(event) {
  return event.startDate !== event.endDate;
}

function rangeColorStyles(color) {
  const normalized = color.replace("#", "");
  const hex =
    normalized.length === 3
      ? normalized
          .split("")
          .map((character) => character + character)
          .join("")
      : normalized.padEnd(6, "0").slice(0, 6);
  const red = Number.parseInt(hex.slice(0, 2), 16);
  const green = Number.parseInt(hex.slice(2, 4), 16);
  const blue = Number.parseInt(hex.slice(4, 6), 16);
  return {
    start: `rgba(${red}, ${green}, ${blue}, 0.3)`,
    end: `rgba(${red}, ${green}, ${blue}, 0.48)`,
    shadow: `rgba(${red}, ${green}, ${blue}, 0.18)`,
  };
}

function applyRangeColor(element, color) {
  const styles = rangeColorStyles(color);
  element.style.setProperty("--range-color", color);
  element.style.setProperty("--range-fill-start", styles.start);
  element.style.setProperty("--range-fill-end", styles.end);
  element.style.setProperty("--range-shadow", styles.shadow);
}

function formatTimelineDate(date) {
  const [year, month, day] = date.split("-");
  return `${year}/${month}/${day}`;
}

function splitLegacyDetail(detail) {
  const normalized = detail.trim();
  const firstBreak = normalized.indexOf("\n");

  if (firstBreak > 0) {
    return {
      title: normalized.slice(0, firstBreak),
      detail: normalized.slice(firstBreak + 1).trim(),
    };
  }

  return {
    title: normalized || "未命名事件",
    detail: "",
  };
}

function renderTimeline() {
  const sortedEvents = assignEventLanes(events);
  const pointLaneStep = sortedEvents.some(
    (event) => !isRangeEvent(event) && event.images?.length,
  )
    ? POINT_IMAGE_LANE_STEP
    : POINT_LANE_STEP;
  const rangeLaneStep = sortedEvents.some(
    (event) => isRangeEvent(event) && event.images?.length,
  )
    ? RANGE_IMAGE_LANE_STEP
    : RANGE_LANE_STEP;
  const laneMetrics = {
    pointLaneCount: sortedEvents.some((event) => !isRangeEvent(event))
      ? Math.max(
          ...sortedEvents
            .filter((event) => !isRangeEvent(event))
            .map((event) => event.pointLane),
        ) + 1
      : 0,
    rangeLaneCount: sortedEvents.some(isRangeEvent)
      ? Math.max(
          ...sortedEvents.filter(isRangeEvent).map((event) => event.rangeLane),
        ) + 1
      : 0,
    pointLaneStep,
    rangeLaneStep,
  };
  const currentEvents = [];
  const historyEvents = [];

  sortedEvents.forEach((event) => {
    if (!isRangeEvent(event)) {
      (event.startDate < currentDateKey ? historyEvents : currentEvents).push(event);
      return;
    }

    if (event.endDate < currentDateKey) {
      historyEvents.push(withDisplayRange(event, event.startDate, event.endDate, "history"));
      return;
    }

    if (event.startDate >= currentDateKey) {
      currentEvents.push(withDisplayRange(event, event.startDate, event.endDate, "current"));
      return;
    }

    // Ongoing plans appear on both pages. Today is the shared boundary so the
    // gray elapsed segment and colored remaining segment stay visually continuous.
    historyEvents.push(
      withDisplayRange(event, event.startDate, currentDateKey, "elapsed"),
    );
    currentEvents.push(
      withDisplayRange(event, currentDateKey, event.endDate, "remaining"),
    );
  });

  renderEventCollection({
    timeline: elements.timeline,
    emptyState: elements.emptyState,
    displayedEvents: currentEvents,
    keyword: "",
    emptyTitle: "添加你的第一件事",
    emptyText: "它会出现在这条时间轴上",
    laneMetrics,
  });
  renderEventCollection({
    timeline: elements.historyTimeline,
    emptyState: elements.historyEmptyState,
    displayedEvents: historyEvents,
    keyword: "",
    emptyTitle: "过去",
    emptyText: "时间过去后，事件会自动来到这里",
    isHistory: true,
    laneMetrics,
  });
  renderOverviewPanels();

  scheduleTimelineFit();
  return { currentCount: currentEvents.length, historyCount: historyEvents.length };
}

function renderOverviewPanels() {
  const sortedEvents = [...events].sort((a, b) =>
    eventTimestamp(a).localeCompare(eventTimestamp(b)),
  );
  const todayEvents = sortedEvents.filter(
    (event) => event.startDate <= currentDateKey && event.endDate >= currentDateKey,
  );
  const recentEvents = sortedEvents.filter((event) => event.startDate > currentDateKey);

  renderOverviewList(elements.todayOverview, todayEvents.slice(0, 3), "今天还没有事项", true);
  renderOverviewList(
    elements.recentOverview,
    recentEvents.slice(0, 3),
    "暂时没有最近事项",
    false,
  );
}

function renderOverviewList(container, overviewEvents, emptyText, isToday) {
  if (!overviewEvents.length) {
    container.innerHTML = `<p class="overview-empty">${emptyText}</p>`;
    return;
  }

  container.innerHTML = overviewEvents
    .map((event) => {
      const meta = isToday
        ? overviewTodayMeta(event)
        : `${formatShortDate(event.startDate)} ${event.startTime}`;
      return `
        <button class="overview-item" type="button" data-overview-event-id="${event.id}">
          <span class="overview-time">${meta}</span>
          <strong>${escapeHtml(event.title)}</strong>
        </button>
      `;
    })
    .join("");
}

function overviewTodayMeta(event) {
  if (isRangeEvent(event)) {
    return event.endDate === currentDateKey
      ? `截至 ${event.endTime}`
      : `至 ${formatShortDate(event.endDate)}`;
  }
  return event.startTime === event.endTime
    ? event.startTime
    : `${event.startTime}–${event.endTime}`;
}

function formatShortDate(date) {
  const [, month, day] = date.split("-");
  return `${month}/${day}`;
}

function assignEventLanes(sourceEvents) {
  const pointLaneDates = [];
  const rangeLaneEndDates = [];
  return [...sourceEvents]
    .sort((a, b) => eventTimestamp(a).localeCompare(eventTimestamp(b)))
    .map((event) => {
      if (!isRangeEvent(event)) {
        let pointLane = pointLaneDates.findIndex((date) => date !== event.startDate);
        if (pointLane === -1) pointLane = pointLaneDates.length;
        pointLaneDates[pointLane] = event.startDate;
        return { ...event, pointLane };
      }

      let rangeLane = rangeLaneEndDates.findIndex(
        (endDate) => endDate < event.startDate,
      );
      if (rangeLane === -1) rangeLane = rangeLaneEndDates.length;
      rangeLaneEndDates[rangeLane] = event.endDate;
      return { ...event, rangeLane };
    });
}

function withDisplayRange(event, displayStartDate, displayEndDate, segment) {
  return {
    ...event,
    displayStartDate,
    displayEndDate,
    segment,
  };
}

function handleSharedSearch(input) {
  sharedSearchKeyword = input.value;
  elements.searchInput.value = sharedSearchKeyword;
  elements.historySearchInput.value = sharedSearchKeyword;
  renderSearchResults();
}

function clearSharedSearch() {
  sharedSearchKeyword = "";
  elements.searchInput.value = "";
  elements.historySearchInput.value = "";
  closeSearchResults();
}

function renderSearchResults() {
  const keyword = sharedSearchKeyword.trim().toLowerCase();
  if (!keyword) {
    closeSearchResults();
    return;
  }

  const matches = [...events]
    .filter((event) =>
      `${event.title} ${event.detail || ""}`.toLowerCase().includes(keyword),
    )
    .sort((a, b) => eventTimestamp(a).localeCompare(eventTimestamp(b)));
  const markup = matches.length
    ? matches.map(searchResultMarkup).join("")
    : '<div class="search-no-result">没有找到相关事件</div>';

  [elements.searchResults, elements.historySearchResults].forEach((panel) => {
    panel.innerHTML = markup;
    panel.classList.add("open");
  });
}

function searchResultMarkup(event) {
  const range = isRangeEvent(event);
  const timeText = range
    ? `${formatTimelineDate(event.startDate)} ${event.startTime} — ${formatTimelineDate(event.endDate)} ${event.endTime}`
    : `${formatTimelineDate(event.startDate)} ${event.startTime}–${event.endTime}`;
  const status =
    event.endDate < currentDateKey
      ? "已过去"
      : event.startDate > currentDateKey
        ? "未开始"
        : "进行中";
  return `
    <button class="search-result-item" type="button" data-event-id="${event.id}">
      <span class="search-result-main">
        <strong>${escapeHtml(event.title)}</strong>
        <span>${timeText}</span>
      </span>
      <span class="search-result-meta">${range ? "长期计划" : "单日事件"} · ${status}</span>
    </button>
  `;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function closeSearchResults() {
  elements.searchResults.classList.remove("open");
  elements.historySearchResults.classList.remove("open");
}

function locateSearchResult(id) {
  const event = events.find((item) => item.id === id);
  if (!event) return;
  const targetHistory = event.endDate < currentDateKey;
  updateManualZoom("reset");
  targetHistory ? showHistoryPage() : showCurrentPage();
  closeSearchResults();

  window.setTimeout(() => {
    const timeline = targetHistory ? elements.historyTimeline : elements.timeline;
    const candidates = [...timeline.querySelectorAll(`[data-id="${CSS.escape(id)}"]`)];
    const target =
      candidates.find((candidate) =>
        targetHistory
          ? !candidate.classList.contains("range-segment-remaining")
          : !candidate.classList.contains("range-segment-elapsed"),
      ) || candidates[0];
    if (!target) return;
    target.scrollIntoView({ behavior: "smooth", block: "center", inline: "center" });
    target.classList.remove("located");
    window.requestAnimationFrame(() => target.classList.add("located"));
  }, 480);
}

function renderEventCollection({
  timeline,
  emptyState,
  displayedEvents,
  keyword,
  emptyTitle,
  emptyText,
  isHistory = false,
  laneMetrics,
}) {
  timeline.innerHTML = "";
  emptyState.classList.toggle("visible", displayedEvents.length === 0);
  if (timeline === elements.timeline) {
    elements.emptyAddButton.classList.toggle("visible", displayedEvents.length === 0);
  }

  const emptyTitleElement = emptyState.querySelector("strong");
  const emptyTextElement = emptyState.querySelector("span");
  if (keyword && displayedEvents.length === 0) {
    emptyTitleElement.textContent = "没有找到相关事件";
    if (emptyTextElement) emptyTextElement.textContent = "换一个关键词试试";
  } else {
    emptyTitleElement.textContent = emptyTitle;
    if (emptyTextElement) emptyTextElement.textContent = emptyText;
  }

  const pointEvents = displayedEvents.filter((event) => !isRangeEvent(event));
  const rangeEvents = displayedEvents.filter(isRangeEvent);
  const groupedEvents = Object.groupBy
    ? Object.groupBy(pointEvents, (event) => event.startDate)
    : pointEvents.reduce((groups, event) => {
        (groups[event.startDate] ||= []).push(event);
        return groups;
      }, {});
  const dates = [
    ...new Set([
      ...pointEvents.map((event) => event.startDate),
      ...rangeEvents.flatMap((event) => [
        event.displayStartDate || event.startDate,
        event.displayEndDate || event.endDate,
      ]),
    ]),
  ].sort();

  dates.forEach((date, groupIndex) => {
    const dayEvents = groupedEvents[date] || [];
    const group = elements.dateGroupTemplate.content.firstElementChild.cloneNode(true);
    const relatedRange = rangeEvents.find(
      (event) =>
        (event.displayStartDate || event.startDate) === date ||
        (event.displayEndDate || event.endDate) === date,
    );
    const color = isHistory
      ? "#959ba8"
      : dayEvents[0]?.color || relatedRange?.color || COLORS[groupIndex % COLORS.length];
    group.dataset.date = date;
    group.classList.toggle("range-only-date", dayEvents.length === 0);
    group.style.setProperty("--event-color", color);
    group.style.animationDelay = `${groupIndex * 45}ms`;
    group.querySelector(".group-date").textContent = formatTimelineDate(date);

    const dayList = group.querySelector(".day-events");
    dayEvents.forEach((event) => {
      const card = elements.eventTemplate.content.firstElementChild.cloneNode(true);
      card.dataset.id = event.id;
      card.dataset.lane = String(event.pointLane);
      card.style.setProperty("--event-lane", event.pointLane);
      card.querySelector(".event-time").textContent =
        event.startTime === event.endTime
          ? event.startTime
          : `${event.startTime}–${event.endTime}`;
      card.querySelector("h2").textContent = event.title;
      if (event.images?.length) {
        const imageWrap = card.querySelector(".event-image-wrap");
        const image = imageWrap.querySelector("img");
        image.src = event.images[0].data;
        image.alt = event.title;
        imageWrap.hidden = false;
        card.classList.add("has-image");
      }
      card.addEventListener("click", () => openEditor(event.id));
      card.addEventListener("keydown", (keyboardEvent) => {
        if (keyboardEvent.key === "Enter" || keyboardEvent.key === " ") {
          keyboardEvent.preventDefault();
          openEditor(event.id);
        }
      });

      card.querySelector(".delete-button").addEventListener("click", (clickEvent) => {
        clickEvent.stopPropagation();
        deleteEvent(event.id);
      });
      dayList.appendChild(card);
    });

    timeline.appendChild(group);
  });

  rangeEvents.forEach((event) => {
    const range = document.createElement("article");
    range.className = "range-event";
    if (event.segment) range.classList.add(`range-segment-${event.segment}`);
    range.dataset.id = event.id;
    range.dataset.startDate = event.displayStartDate || event.startDate;
    range.dataset.endDate = event.displayEndDate || event.endDate;
    range.dataset.lane = String(event.rangeLane);
    range.tabIndex = 0;
    applyRangeColor(range, isHistory ? "#959ba8" : event.color);
    range.innerHTML = `
      <span class="range-title"></span>
      <button class="range-delete-button" type="button" aria-label="删除事件">×</button>
    `;
    range.querySelector(".range-title").textContent = event.title;
    range.addEventListener("click", () => openEditor(event.id));
    range.addEventListener("keydown", (keyboardEvent) => {
      if (keyboardEvent.key === "Enter" || keyboardEvent.key === " ") {
        keyboardEvent.preventDefault();
        openEditor(event.id);
      }
    });
    range.querySelector(".range-delete-button").addEventListener("click", (clickEvent) => {
      clickEvent.stopPropagation();
      deleteEvent(event.id);
    });
    timeline.appendChild(range);
    if (event.images?.length) {
      timeline.appendChild(createRangeGallery(event, isHistory));
    }

    if (event.segment !== "remaining") {
      timeline.appendChild(createRangeBoundary(event, "start", isHistory));
    }
    if (event.segment !== "elapsed") {
      timeline.appendChild(createRangeBoundary(event, "end", isHistory));
    }
  });
  timeline.dataset.pointLaneCount = String(laneMetrics.pointLaneCount);
  timeline.dataset.rangeLaneCount = String(laneMetrics.rangeLaneCount);
  timeline.dataset.pointLaneStep = String(laneMetrics.pointLaneStep);
  timeline.dataset.rangeLaneStep = String(laneMetrics.rangeLaneStep);
  timeline.style.setProperty("--point-lane-count", laneMetrics.pointLaneCount);
  timeline.style.setProperty("--range-lane-count", laneMetrics.rangeLaneCount);
  timeline.style.setProperty("--point-lane-step", `${laneMetrics.pointLaneStep}px`);
  timeline.style.setProperty("--range-lane-step", `${laneMetrics.rangeLaneStep}px`);
}

function createRangeGallery(event, isHistory) {
  const gallery = document.createElement("div");
  gallery.className = "range-gallery";
  if (event.segment) gallery.classList.add(`range-gallery-${event.segment}`);
  gallery.dataset.rangeOwner = event.id;
  gallery.dataset.startDate = event.displayStartDate || event.startDate;
  gallery.dataset.endDate = event.displayEndDate || event.endDate;
  gallery.dataset.lane = String(event.rangeLane);
  gallery.style.setProperty("--image-count", event.images.length);
  gallery.style.setProperty("--range-color", isHistory ? "#959ba8" : event.color);
  event.images.forEach((image, index) => {
    const item = document.createElement("img");
    item.src = image.data;
    item.alt = `${event.title} 图片 ${index + 1}`;
    item.addEventListener("load", scheduleTimelineFit, { once: true });
    gallery.appendChild(item);
  });
  gallery.addEventListener("click", () => openEditor(event.id));
  return gallery;
}

function createRangeBoundary(event, side, isHistory) {
  const boundary = document.createElement("span");
  boundary.className = `range-boundary range-boundary-${side}`;
  boundary.dataset.rangeOwner = event.id;
  boundary.dataset.side = side;
  boundary.dataset.date =
    side === "start"
      ? event.displayStartDate || event.startDate
      : event.displayEndDate || event.endDate;
  boundary.setAttribute("aria-hidden", "true");
  boundary.style.setProperty("--range-color", isHistory ? "#959ba8" : event.color);
  boundary.innerHTML = `
    <span class="range-axis-tick"></span>
    <span class="range-end-cap"></span>
  `;
  return boundary;
}

function scheduleTimelineFit() {
  window.cancelAnimationFrame(fitFrame);
  fitFrame = window.requestAnimationFrame(() => {
    prepareTimelineWidth(elements.timeline);
    prepareTimelineWidth(elements.historyTimeline);
    const currentScale = calculateTimelineScale(elements.timeline);
    const historyScale = calculateTimelineScale(elements.historyTimeline);
    const hasContinuousRange =
      elements.timeline.querySelector(".range-segment-remaining") &&
      elements.historyTimeline.querySelector(".range-segment-elapsed");
    const sharedScale = hasContinuousRange
      ? Math.min(currentScale, historyScale)
      : null;

    fitTimeline(elements.timeline, sharedScale ?? currentScale);
    fitTimeline(elements.historyTimeline, sharedScale ?? historyScale);
  });
}

function prepareTimelineWidth(timeline) {
  const area = timeline.parentElement;
  const sideSpace = window.innerWidth <= 760 ? 96 : 128;
  const baseWidth = Math.max(area.clientWidth - sideSpace, 1);
  timeline.dataset.baseWidth = String(baseWidth);
  timeline.style.width = `${baseWidth}px`;
}

function calculateTimelineScale(timeline) {
  const groups = [...timeline.querySelectorAll(".date-group")];
  const groupCount = groups.length;
  if (!groupCount) return 1;

  const eventElements = [...timeline.querySelectorAll(".timeline-event, .range-event")];
  const pointLaneCount = Number(timeline.dataset.pointLaneCount) || 0;
  const rangeLaneCount = Number(timeline.dataset.rangeLaneCount) || 0;
  const pointLaneStep = Number(timeline.dataset.pointLaneStep) || POINT_LANE_STEP;
  const rangeLaneStep = Number(timeline.dataset.rangeLaneStep) || RANGE_LANE_STEP;
  const totalEvents = eventElements.length;
  const area = timeline.parentElement;
  const availableWidth = Math.max(timeline.clientWidth - 16, 1);
  const availableHeight = Math.max(area.clientHeight - 24, 1);

  // Base dimensions describe the relaxed layout. The final scale is whichever
  // constraint is tighter: horizontal date count or the separated event areas.
  const widthScale = availableWidth / (groupCount * 235);
  const heightScale =
    availableHeight / (94 + pointLaneCount * pointLaneStep + rangeLaneCount * rangeLaneStep);
  const relaxedScale = totalEvents <= 3 ? 1.24 : totalEvents <= 6 ? 1.08 : 1;
  return Math.max(0.01, Math.min(relaxedScale, widthScale, heightScale));
}

function fitTimeline(timeline, scale) {
  const groups = [...timeline.querySelectorAll(".date-group")];
  const groupCount = groups.length;
  const area = timeline.parentElement;
  if (!groupCount) {
    area.style.setProperty("--timeline-line-y", `${timeline.offsetTop + 50}px`);
    return;
  }
  const baseWidth = Number(timeline.dataset.baseWidth) || timeline.clientWidth;
  const effectiveScale = scale * manualZoom;
  timeline.style.width = `${baseWidth * manualZoom}px`;

  timeline.style.setProperty("--group-count", groupCount);
  timeline.style.setProperty("--timeline-scale", effectiveScale.toFixed(4));
  timeline.dataset.density =
    effectiveScale < 0.38 ? "tiny" : effectiveScale < 0.7 ? "compact" : "relaxed";

  const pointLaneCount = Number(timeline.dataset.pointLaneCount) || 0;
  const pointLaneStep = Number(timeline.dataset.pointLaneStep) || POINT_LANE_STEP;
  const linePosition = 50 + pointLaneCount * pointLaneStep;
  const lineOffset = timeline.offsetTop + linePosition * effectiveScale;
  area.style.setProperty("--timeline-line-y", `${lineOffset}px`);
  positionRangeEvents(timeline, effectiveScale);
}

function updateManualZoom(action) {
  if (action === "in") manualZoom = Math.min(3, manualZoom + 0.25);
  if (action === "out") manualZoom = Math.max(1, manualZoom - 0.25);
  if (action === "reset") manualZoom = 1;

  const zoomed = manualZoom > 1;
  [elements.timeline.parentElement, elements.historyTimeline.parentElement].forEach((area) => {
    area.classList.toggle("zoomed", zoomed);
    if (!zoomed) {
      area.scrollLeft = 0;
      area.scrollTop = 0;
    }
  });
  elements.zoomControls.forEach((controls) => {
    controls.querySelector(".zoom-reset").textContent =
      manualZoom === 1 ? "自动" : `${Math.round(manualZoom * 100)}%`;
  });
  scheduleTimelineFit();
}

function positionRangeEvents(timeline, scale) {
  const timelineRect = timeline.getBoundingClientRect();
  const pageRect = timeline.closest(".page").getBoundingClientRect();
  const groups = new Map(
    [...timeline.querySelectorAll(".date-group")].map((group) => [
      group.dataset.date,
      group.getBoundingClientRect(),
    ]),
  );
  const pointLaneCount = Number(timeline.dataset.pointLaneCount) || 0;
  const pointLaneStep = Number(timeline.dataset.pointLaneStep) || POINT_LANE_STEP;
  const rangeLaneStepBase = Number(timeline.dataset.rangeLaneStep) || RANGE_LANE_STEP;
  const linePosition = 50 + pointLaneCount * pointLaneStep;
  const lineTop = linePosition * scale;
  const rangeStart = lineTop + Math.max(12 * scale, 8);
  const rangeLaneStep = Math.max(rangeLaneStepBase * scale, 14);

  timeline.querySelectorAll(".range-event").forEach((range) => {
    const start = groups.get(range.dataset.startDate);
    const end = groups.get(range.dataset.endDate);
    if (!start || !end) return;
    const lane = Number(range.dataset.lane);
    let left = start.left + start.width / 2 - timelineRect.left;
    let right = end.left + end.width / 2 - timelineRect.left;

    if (range.classList.contains("range-segment-elapsed")) {
      right = pageRect.right - timelineRect.left;
    }
    if (range.classList.contains("range-segment-remaining")) {
      left = pageRect.left - timelineRect.left;
    }

    const rangeTop = rangeStart + lane * rangeLaneStep;
    const rangeWidth = Math.max(right - left, 8 * scale);
    range.style.left = `${left}px`;
    range.style.width = `${rangeWidth}px`;
    range.style.top = `${rangeTop}px`;

    const gallery = timeline.querySelector(
      `.range-gallery[data-range-owner="${CSS.escape(range.dataset.id)}"]`,
    );
    if (gallery) {
      gallery.style.left = `${left}px`;
      gallery.style.width = `${rangeWidth}px`;
      gallery.style.top = `${rangeTop + Math.max(21 * scale, 16)}px`;
      sizeRangeGalleryImages(gallery, rangeWidth, scale);
    }

    timeline
      .querySelectorAll(`.range-boundary[data-range-owner="${CSS.escape(range.dataset.id)}"]`)
      .forEach((boundary) => {
        const boundaryLeft = boundary.dataset.side === "start" ? left : left + rangeWidth;
        boundary.style.left = `${boundaryLeft}px`;
        boundary
          .querySelector(".range-axis-tick")
          .style.setProperty("--tick-top", `${lineTop - Math.max(5 * scale, 4)}px`);
        boundary
          .querySelector(".range-axis-tick")
          .style.setProperty("--tick-height", `${Math.max(10 * scale, 8)}px`);
        boundary
          .querySelector(".range-end-cap")
          .style.setProperty("--cap-top", `${rangeTop}px`);
        boundary
          .querySelector(".range-end-cap")
          .style.setProperty("--cap-height", `${range.offsetHeight}px`);
      });
  });
}

function sizeRangeGalleryImages(gallery, galleryWidth, scale) {
  const images = [...gallery.querySelectorAll("img")];
  if (!images.length) return;

  const targetHeight = Math.max(22, 48 * scale);
  const gap = Math.max(2, 5 * scale);
  const contentWidth = Math.max(galleryWidth - gap * (images.length - 1), 1);
  const ratios = images.map((image) =>
    image.naturalWidth && image.naturalHeight
      ? image.naturalWidth / image.naturalHeight
      : 4 / 3,
  );
  const naturalTotalWidth = ratios.reduce(
    (total, ratio) => total + targetHeight * ratio,
    0,
  );
  const shrinkScale = Math.min(1, contentWidth / naturalTotalWidth);
  const imageHeight = targetHeight * shrinkScale;

  gallery.style.setProperty("--gallery-gap", `${gap}px`);
  images.forEach((image, index) => {
    image.style.width = `${imageHeight * ratios[index]}px`;
    image.style.height = `${imageHeight}px`;
  });
}

function syncCurrentDate() {
  currentDateKey = localDateValue();
  renderTimeline();
  scheduleDateRefresh();
}

function scheduleDateRefresh() {
  window.clearTimeout(dateRefreshTimer);
  const now = new Date();
  const nextMidnight = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1,
    0,
    0,
    2,
  );
  dateRefreshTimer = window.setTimeout(syncCurrentDate, nextMidnight - now);
}

function showHistoryPage() {
  elements.pageTrack.classList.add("show-history");
  scheduleTimelineFit();
}

function showCurrentPage() {
  elements.pageTrack.classList.remove("show-history");
  scheduleTimelineFit();
}

function isEditorRangeEvent() {
  return Boolean(
    elements.eventDate.value &&
      elements.eventEndDate.value &&
      elements.eventDate.value !== elements.eventEndDate.value,
  );
}

function updateImageSelectionMode(notify = false) {
  const range = isEditorRangeEvent();
  elements.eventImages.multiple = range;
  elements.imagePickerButton.title = range ? "添加图片（可多选）" : "添加图片（限一张）";
  elements.imagePickerButton.setAttribute(
    "aria-label",
    range ? "添加图片，可多选" : "添加图片，限一张",
  );
  if (!range && editorImages.length > 1) {
    editorImages = editorImages.slice(0, 1);
    renderImagePreviews();
    if (notify) showToast("单日事项只能保留一张图片");
  }
}

function renderImagePreviews() {
  elements.imagePreviewList.innerHTML = "";
  editorImages.forEach((image, index) => {
    const preview = document.createElement("div");
    preview.className = "image-preview";
    const thumbnail = document.createElement("img");
    thumbnail.src = image.data;
    thumbnail.alt = `已选择图片 ${index + 1}`;
    const removeButton = document.createElement("button");
    removeButton.type = "button";
    removeButton.dataset.imageId = image.id;
    removeButton.setAttribute("aria-label", `移除图片 ${index + 1}`);
    removeButton.textContent = "×";
    preview.append(thumbnail, removeButton);
    elements.imagePreviewList.appendChild(preview);
  });
  elements.imagePickerButton.classList.toggle("has-images", editorImages.length > 0);
  scheduleEditorFit();
}

function readBlobAsDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function loadLocalImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("图片无法读取"));
    };
    image.src = url;
  });
}

async function compressImage(file) {
  const image = await loadLocalImage(file);
  const maxSide = 1280;
  const scale = Math.min(1, maxSide / Math.max(image.naturalWidth, image.naturalHeight));
  const width = Math.max(1, Math.round(image.naturalWidth * scale));
  const height = Math.max(1, Math.round(image.naturalHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  context.drawImage(image, 0, 0, width, height);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.78));
  if (!blob) throw new Error("图片压缩失败");
  return {
    id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
    data: await readBlobAsDataUrl(blob),
  };
}

async function handleImageSelection() {
  const files = [...elements.eventImages.files];
  elements.eventImages.value = "";
  if (!files.length) return;

  const range = isEditorRangeEvent();
  const selectedFiles = range ? files : files.slice(0, 1);
  if (!range && files.length > 1) showToast("单日事项只能上传一张图片");

  elements.imagePickerButton.disabled = true;
  elements.imagePickerButton.classList.add("loading");
  try {
    const compressedImages = [];
    for (const file of selectedFiles) {
      compressedImages.push(await compressImage(file));
    }
    editorImages = range ? [...editorImages, ...compressedImages] : compressedImages;
    renderImagePreviews();
  } catch {
    showToast("图片读取失败，请换一张再试");
  } finally {
    elements.imagePickerButton.disabled = false;
    elements.imagePickerButton.classList.remove("loading");
  }
}

function openEditor(id = "") {
  const event = events.find((item) => item.id === id);
  const isEditing = Boolean(event);
  elements.editingId.value = event?.id || "";
  elements.eventDate.value = event?.startDate || localDateValue();
  elements.eventTime.value = event?.startTime || currentTimeValue();
  elements.eventEndDate.value = event?.endDate || elements.eventDate.value;
  elements.eventEndTime.value = event?.endTime || elements.eventTime.value;
  syncEndMinimum();
  elements.eventTitle.value = event?.title || "";
  elements.eventDetail.value = event?.detail || "";
  editorImages = (event?.images || []).map((image) => ({ ...image }));
  updateImageSelectionMode();
  renderImagePreviews();
  elements.cancelButton.textContent = isEditing ? "保存" : "取消";
  elements.cancelButton.dataset.action = isEditing ? "save" : "cancel";
  elements.saveButton.textContent = isEditing ? "删除" : "保存";
  elements.saveButton.type = isEditing ? "button" : "submit";
  elements.saveButton.dataset.action = isEditing ? "delete" : "save";
  elements.saveButton.classList.toggle("danger-action", isEditing);
  updateCharCount();

  elements.editorPage.classList.add("open");
  elements.editorPage.setAttribute("aria-hidden", "false");
  document.body.style.overflow = "hidden";
  scheduleEditorFit();
  window.setTimeout(() => elements.eventTitle.focus({ preventScroll: true }), 220);
}

function scheduleEditorFit() {
  window.cancelAnimationFrame(editorFitFrame);
  editorFitFrame = window.requestAnimationFrame(fitEditor);
}

function fitEditor() {
  if (!elements.editorPage.classList.contains("open")) return;
  const form = elements.eventForm;
  form.style.setProperty("--editor-scale", 1);

  const availableWidth = Math.max(elements.editorPage.clientWidth - 32, 1);
  const availableHeight = Math.max(elements.editorPage.clientHeight - 92, 1);
  const widthScale = availableWidth / form.scrollWidth;
  const heightScale = availableHeight / form.scrollHeight;
  const scale = Math.min(1, widthScale, heightScale);

  form.style.setProperty("--editor-scale", scale.toFixed(4));
}

function closeEditor() {
  elements.editorPage.classList.remove("open");
  elements.editorPage.setAttribute("aria-hidden", "true");
  document.body.style.overflow = "";
  elements.eventForm.reset();
  elements.editingId.value = "";
  editorImages = [];
  elements.imagePreviewList.innerHTML = "";
  resetFormActions();
  updateCharCount();
}

function resetFormActions() {
  elements.cancelButton.textContent = "取消";
  elements.cancelButton.dataset.action = "cancel";
  elements.saveButton.textContent = "保存";
  elements.saveButton.type = "submit";
  elements.saveButton.dataset.action = "save";
  elements.saveButton.classList.remove("danger-action");
}

async function submitEvent(submitEvent) {
  submitEvent.preventDefault();
  const id = elements.editingId.value;
  const existing = events.find((event) => event.id === id);
  const eventData = {
    id: id || `${Date.now()}-${Math.random().toString(16).slice(2)}`,
    startDate: elements.eventDate.value,
    startTime: elements.eventTime.value,
    endDate: elements.eventEndDate.value,
    endTime: elements.eventEndTime.value,
    title: elements.eventTitle.value.trim(),
    detail: elements.eventDetail.value.trim(),
    images: isEditorRangeEvent() ? [...editorImages] : editorImages.slice(0, 1),
    color: existing?.color || COLORS[events.length % COLORS.length],
  };

  if (!eventData.title) {
    elements.eventTitle.focus();
    return;
  }

  if (eventEndTimestamp(eventData) < eventTimestamp(eventData)) {
    showToast("截止时间不能早于开始时间");
    elements.eventEndDate.focus();
    return;
  }

  if (id) {
    events = events.map((event) => (event.id === id ? eventData : event));
  } else {
    events.push(eventData);
  }

  await saveEvents();
  closeEditor();
  clearSharedSearch();
  renderTimeline();
  if (eventData.endDate < currentDateKey) {
    showHistoryPage();
  } else {
    showCurrentPage();
  }
  showToast(id ? "修改已保存" : "已保存到时间轴");
}

function deleteEvent(id) {
  events = events.filter((event) => event.id !== id);
  saveEvents();
  renderTimeline();
  showToast("事件已删除");
}

function deleteEditingEvent() {
  const id = elements.editingId.value;
  if (!id) return;
  closeEditor();
  deleteEvent(id);
}

function handleLeftFormAction() {
  if (elements.cancelButton.dataset.action === "save") {
    elements.eventForm.requestSubmit();
  } else {
    closeEditor();
  }
}

function updateCharCount() {
  elements.charCount.textContent = `${elements.eventDetail.value.length}/500`;
}

function limitEventTitle() {
  const characters = Array.from(elements.eventTitle.value);
  if (characters.length > 8) {
    elements.eventTitle.value = characters.slice(0, 8).join("");
  }
}

function syncEndMinimum() {
  elements.eventEndDate.min = elements.eventDate.value;
  if (elements.eventEndDate.value < elements.eventDate.value) {
    elements.eventEndDate.value = elements.eventDate.value;
  }
  if (
    elements.eventEndDate.value === elements.eventDate.value &&
    elements.eventEndTime.value < elements.eventTime.value
  ) {
    elements.eventEndTime.value = elements.eventTime.value;
  }
}

function showToast(message) {
  window.clearTimeout(toastTimer);
  elements.toast.textContent = message;
  elements.toast.classList.add("show");
  toastTimer = window.setTimeout(() => elements.toast.classList.remove("show"), 1800);
}

function populateExportYears() {
  const currentYear = new Date().getFullYear();
  const eventYears = events.flatMap((event) => [
    Number(event.startDate?.slice(0, 4)),
    Number(event.endDate?.slice(0, 4)),
  ]);
  const validYears = eventYears.filter(Number.isFinite);
  const startYear = Math.min(currentYear - 5, ...validYears);
  const endYear = Math.max(currentYear + 2, ...validYears);
  const selectedYear = Number(elements.exportYear.value) || currentYear;
  elements.exportYear.innerHTML = "";
  for (let year = endYear; year >= startYear; year -= 1) {
    const option = document.createElement("option");
    option.value = String(year);
    option.textContent = `${year}年`;
    option.selected = year === selectedYear;
    elements.exportYear.appendChild(option);
  }
}

function setExportMode(mode) {
  exportMode = mode;
  elements.exportModeButtons.forEach((button) => {
    button.classList.toggle("active", button.dataset.exportMode === mode);
  });
  const yearly = mode === "year";
  elements.exportMonthField.classList.toggle("hidden", yearly);
  elements.exportSelects.classList.toggle("year-mode", yearly);
}

function openExportDialog() {
  const now = new Date();
  populateExportYears();
  elements.exportYear.value = String(now.getFullYear());
  elements.exportMonth.value = String(now.getMonth() + 1);
  setExportMode("month");
  elements.exportDialog.classList.add("open");
  elements.exportDialog.setAttribute("aria-hidden", "false");
}

function closeExportDialog() {
  elements.exportDialog.classList.remove("open");
  elements.exportDialog.setAttribute("aria-hidden", "true");
}

function selectedExportPeriod() {
  const year = Number(elements.exportYear.value);
  if (exportMode === "year") {
    return {
      startDate: `${year}-01-01`,
      endDate: `${year}-12-31`,
      title: `${year}年度总结`,
      filename: `人生大事记-${year}年度总结.png`,
    };
  }

  const month = Number(elements.exportMonth.value);
  const monthText = String(month).padStart(2, "0");
  const lastDay = new Date(year, month, 0).getDate();
  return {
    startDate: `${year}-${monthText}-01`,
    endDate: `${year}-${monthText}-${String(lastDay).padStart(2, "0")}`,
    title: `${year}年${month}月总结`,
    filename: `人生大事记-${year}年${month}月总结.png`,
  };
}

function clipExportEvents(period) {
  return events
    .filter(
      (event) => event.endDate >= period.startDate && event.startDate <= period.endDate,
    )
    .map((event) => ({
      ...event,
      exportStartDate: event.startDate < period.startDate ? period.startDate : event.startDate,
      exportEndDate: event.endDate > period.endDate ? period.endDate : event.endDate,
    }))
    .sort((a, b) => eventTimestamp(a).localeCompare(eventTimestamp(b)));
}

function assignExportRangeLanes(rangeEvents) {
  const laneEnds = [];
  return rangeEvents.map((event) => {
    let lane = laneEnds.findIndex((endDate) => endDate < event.exportStartDate);
    if (lane === -1) lane = laneEnds.length;
    laneEnds[lane] = event.exportEndDate;
    return { ...event, exportLane: lane };
  });
}

function exportDateLabel(date) {
  const [year, month, day] = date.split("-");
  return `${year}/${month}/${day}`;
}

function drawRoundedRect(context, x, y, width, height, radius) {
  const safeRadius = Math.min(radius, width / 2, height / 2);
  context.beginPath();
  context.moveTo(x + safeRadius, y);
  context.lineTo(x + width - safeRadius, y);
  context.quadraticCurveTo(x + width, y, x + width, y + safeRadius);
  context.lineTo(x + width, y + height - safeRadius);
  context.quadraticCurveTo(x + width, y + height, x + width - safeRadius, y + height);
  context.lineTo(x + safeRadius, y + height);
  context.quadraticCurveTo(x, y + height, x, y + height - safeRadius);
  context.lineTo(x, y + safeRadius);
  context.quadraticCurveTo(x, y, x + safeRadius, y);
  context.closePath();
}

function fitCanvasText(context, text, maxWidth) {
  if (context.measureText(text).width <= maxWidth) return text;
  let result = Array.from(text);
  while (result.length && context.measureText(`${result.join("")}…`).width > maxWidth) {
    result.pop();
  }
  return `${result.join("")}…`;
}

function loadExportImage(source) {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = source;
  });
}

async function loadExportImages(exportEvents) {
  const sources = [
    ...new Set(
      exportEvents.flatMap((event) => (event.images || []).map((image) => image.data)),
    ),
  ];
  const entries = await Promise.all(
    sources.map(async (source) => [source, await loadExportImage(source)]),
  );
  return new Map(entries);
}

function drawContainedImage(context, image, x, y, width, height) {
  if (!image) return;
  const scale = Math.min(width / image.naturalWidth, height / image.naturalHeight);
  const drawWidth = image.naturalWidth * scale;
  const drawHeight = image.naturalHeight * scale;
  const drawX = x + (width - drawWidth) / 2;
  const drawY = y + (height - drawHeight) / 2;
  context.save();
  drawRoundedRect(context, drawX, drawY, drawWidth, drawHeight, 10);
  context.clip();
  context.drawImage(image, drawX, drawY, drawWidth, drawHeight);
  context.restore();
}

function drawExportRangeBar(context, event, x1, x2, y) {
  const drawSegment = (left, right, color) => {
    if (right <= left) return;
    const styles = rangeColorStyles(color);
    const gradient = context.createLinearGradient(left, y, right, y + 24);
    gradient.addColorStop(0, styles.start);
    gradient.addColorStop(1, styles.end);
    context.fillStyle = gradient;
    drawRoundedRect(context, left, y, right - left, 24, 12);
    context.fill();
  };

  drawSegment(x1, x2, event.color);

  context.fillStyle = event.color;
  context.fillRect(x1 - 2, y - 3, 4, 30);
  context.fillRect(x2 - 2, y - 3, 4, 30);
  context.fillStyle = "#263148";
  context.font = "600 18px -apple-system, BlinkMacSystemFont, sans-serif";
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(fitCanvasText(context, event.title, Math.max(x2 - x1 - 24, 20)), (x1 + x2) / 2, y + 12);
}

function drawExportRangeImages(context, event, imageMap, x1, x2, y) {
  const images = (event.images || [])
    .map((image) => imageMap.get(image.data))
    .filter(Boolean);
  if (!images.length || x2 - x1 < 20) return;

  const availableWidth = x2 - x1;
  const gap = 8;
  const targetHeight = 74;
  const ratios = images.map((image) => image.naturalWidth / image.naturalHeight);
  const naturalWidth = ratios.reduce((sum, ratio) => sum + ratio * targetHeight, 0);
  const contentWidth = Math.max(1, availableWidth - gap * (images.length - 1));
  const scale = Math.min(1, contentWidth / naturalWidth);
  const imageHeight = targetHeight * scale;
  let cursor = x1;
  images.forEach((image, index) => {
    const imageWidth = ratios[index] * imageHeight;
    drawContainedImage(context, image, cursor, y, imageWidth, imageHeight);
    cursor += imageWidth + gap;
  });
}

async function createTimelineSummary(period, exportEvents) {
  const pointEvents = exportEvents.filter((event) => !isRangeEvent(event));
  const rangeEvents = assignExportRangeLanes(
    exportEvents.filter((event) => isRangeEvent(event)),
  );
  const pointGroups = pointEvents.reduce((groups, event) => {
    (groups[event.startDate] ||= []).push(event);
    return groups;
  }, {});
  Object.values(pointGroups).forEach((group) =>
    group.sort((a, b) => eventTimestamp(a).localeCompare(eventTimestamp(b))),
  );
  const maxPointRows = Math.max(0, ...Object.values(pointGroups).map((group) => group.length));
  const rangeLaneCount = Math.max(0, ...rangeEvents.map((event) => event.exportLane + 1));
  const pointLaneHeight = pointEvents.some((event) => event.images?.length) ? 150 : 76;
  const rangeLaneHeight = rangeEvents.some((event) => event.images?.length) ? 126 : 62;
  const dates = [
    ...new Set([
      period.startDate,
      period.endDate,
      ...pointEvents.map((event) => event.startDate),
      ...rangeEvents.flatMap((event) => [event.exportStartDate, event.exportEndDate]),
    ]),
  ].sort();
  const canvasWidth = Math.min(9000, Math.max(1800, dates.length * 220 + 240));
  const baseline = 190 + Math.max(maxPointRows, 1) * pointLaneHeight;
  const canvasHeight = Math.max(
    720,
    baseline + 110 + Math.max(rangeLaneCount, 1) * rangeLaneHeight + 100,
  );
  const renderScale = Math.min(
    1,
    Math.sqrt(15_000_000 / (canvasWidth * canvasHeight)),
  );
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(canvasWidth * renderScale);
  canvas.height = Math.round(canvasHeight * renderScale);
  const context = canvas.getContext("2d");
  context.scale(renderScale, renderScale);
  const imageMap = await loadExportImages(exportEvents);
  const left = 120;
  const right = canvasWidth - 120;
  const usableWidth = right - left;
  const xForDate = (date) => {
    const index = dates.indexOf(date);
    return dates.length === 1
      ? canvasWidth / 2
      : left + (index / (dates.length - 1)) * usableWidth;
  };

  context.fillStyle = "#fbfbfd";
  context.fillRect(0, 0, canvasWidth, canvasHeight);
  const glow = context.createRadialGradient(canvasWidth / 2, baseline, 40, canvasWidth / 2, baseline, canvasWidth * 0.42);
  glow.addColorStop(0, "rgba(220, 226, 248, 0.34)");
  glow.addColorStop(1, "rgba(251, 251, 253, 0)");
  context.fillStyle = glow;
  context.fillRect(0, 0, canvasWidth, canvasHeight);

  context.fillStyle = "#111827";
  context.font = "700 42px -apple-system, BlinkMacSystemFont, sans-serif";
  context.textAlign = "left";
  context.textBaseline = "alphabetic";
  context.fillText("人生大事记", 80, 70);
  context.fillStyle = "#596174";
  context.font = "600 24px -apple-system, BlinkMacSystemFont, sans-serif";
  context.fillText(period.title, 80, 112);
  context.fillStyle = "#9aa1b1";
  context.font = "400 17px -apple-system, BlinkMacSystemFont, sans-serif";
  context.fillText(`${period.startDate.replaceAll("-", "/")} — ${period.endDate.replaceAll("-", "/")} · ${exportEvents.length}件事`, 80, 145);

  context.fillStyle = "#cdd2de";
  context.fillRect(left, baseline, usableWidth, 3);

  dates.forEach((date) => {
    const x = xForDate(date);
    const dayEvents = pointGroups[date] || [];
    const relatedRange = rangeEvents.find(
      (event) => event.exportStartDate === date || event.exportEndDate === date,
    );
    const nodeColor = dayEvents[0]?.color || relatedRange?.color || "#5965e8";
    context.fillStyle = nodeColor;
    if (dayEvents.length) {
      context.beginPath();
      context.arc(x, baseline + 1, 9, 0, Math.PI * 2);
      context.fill();
      context.strokeStyle = "rgba(255,255,255,.9)";
      context.lineWidth = 5;
      context.stroke();
    } else {
      context.fillRect(x - 2, baseline - 11, 4, 24);
    }
    context.fillStyle = nodeColor;
    context.font = "600 16px -apple-system, BlinkMacSystemFont, sans-serif";
    context.textAlign = "center";
    context.fillText(exportDateLabel(date), x, baseline - 19);
  });

  Object.entries(pointGroups).forEach(([date, dayEvents]) => {
    const x = xForDate(date);
    dayEvents.forEach((event, index) => {
      const itemBottom = baseline - 55 - index * pointLaneHeight;
      const image = event.images?.[0] ? imageMap.get(event.images[0].data) : null;
      if (image) {
        drawContainedImage(context, image, x - 55, itemBottom - 92, 110, 72);
      }
      context.fillStyle = event.color;
      context.font = "650 17px -apple-system, BlinkMacSystemFont, sans-serif";
      context.textAlign = "right";
      context.fillText(
        event.startTime === event.endTime
          ? event.startTime
          : `${event.startTime}–${event.endTime}`,
        x - 7,
        itemBottom,
      );
      context.fillStyle = "#172033";
      context.font = "600 18px -apple-system, BlinkMacSystemFont, sans-serif";
      context.textAlign = "left";
      context.fillText(fitCanvasText(context, event.title, 120), x + 7, itemBottom);
    });
  });

  rangeEvents.forEach((event) => {
    const x1 = xForDate(event.exportStartDate);
    const x2 = xForDate(event.exportEndDate);
    const y = baseline + 56 + event.exportLane * rangeLaneHeight;
    drawExportRangeBar(context, event, x1, x2, y);
    drawExportRangeImages(context, event, imageMap, x1, x2, y + 34);
  });

  context.fillStyle = "#a0a7b5";
  context.font = "400 15px -apple-system, BlinkMacSystemFont, sans-serif";
  context.textAlign = "right";
  context.fillText("由「人生大事记」生成", canvasWidth - 70, canvasHeight - 38);
  return canvas;
}

function canvasToBlob(canvas) {
  return new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
}

async function downloadTimelineSummary() {
  const period = selectedExportPeriod();
  const exportEvents = clipExportEvents(period);
  if (!exportEvents.length) {
    showToast("这段时间还没有事项");
    return;
  }

  elements.downloadSummaryButton.disabled = true;
  elements.downloadSummaryButton.textContent = "正在生成图片…";
  try {
    if (document.fonts?.ready) await document.fonts.ready;
    const canvas = await createTimelineSummary(period, exportEvents);
    const blob = await canvasToBlob(canvas);
    if (!blob) throw new Error("PNG export failed");
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = period.filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    closeExportDialog();
    showToast("时间轴图片已下载");
  } catch {
    showToast("图片生成失败，请再试一次");
  } finally {
    elements.downloadSummaryButton.disabled = false;
    elements.downloadSummaryButton.textContent = "下载时间轴图片";
  }
}

async function lockLandscapeOrientation() {
  if (!screen.orientation?.lock) return;
  try {
    await screen.orientation.lock("landscape");
  } catch {
    // Orientation locking is usually allowed after installation or fullscreen launch.
  }
}

function registerOfflineApp() {
  if (!("serviceWorker" in navigator) || !/^https?:$/.test(location.protocol)) return;
  let refreshing = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (refreshing) return;
    refreshing = true;
    window.location.reload();
  });
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./service-worker.js").catch(() => {});
  });
}

elements.addButton.addEventListener("click", () => openEditor());
elements.historyAddButton.addEventListener("click", () => openEditor());
elements.exportButtons.forEach((button) =>
  button.addEventListener("click", openExportDialog),
);
elements.emptyAddButton.addEventListener("click", () => openEditor());
elements.showHistoryButton.addEventListener("click", showHistoryPage);
elements.showCurrentButton.addEventListener("click", showCurrentPage);
elements.backButton.addEventListener("click", closeEditor);
elements.closeExportButton.addEventListener("click", closeExportDialog);
elements.exportModeButtons.forEach((button) => {
  button.addEventListener("click", () => setExportMode(button.dataset.exportMode));
});
elements.downloadSummaryButton.addEventListener("click", downloadTimelineSummary);
elements.exportDialog.addEventListener("click", (event) => {
  if (event.target === elements.exportDialog) closeExportDialog();
});
elements.cancelButton.addEventListener("click", handleLeftFormAction);
elements.saveButton.addEventListener("click", () => {
  if (elements.saveButton.dataset.action === "delete") deleteEditingEvent();
});
elements.eventForm.addEventListener("submit", submitEvent);
elements.eventDetail.addEventListener("input", updateCharCount);
elements.imagePickerButton.addEventListener("click", () => elements.eventImages.click());
elements.eventImages.addEventListener("change", handleImageSelection);
elements.imagePreviewList.addEventListener("click", (event) => {
  const removeButton = event.target.closest("[data-image-id]");
  if (!removeButton) return;
  editorImages = editorImages.filter((image) => image.id !== removeButton.dataset.imageId);
  renderImagePreviews();
});
elements.eventTitle.addEventListener("input", (event) => {
  if (!event.isComposing) limitEventTitle();
});
elements.eventTitle.addEventListener("compositionend", limitEventTitle);
elements.eventDate.addEventListener("change", () => {
  syncEndMinimum();
  updateImageSelectionMode(true);
});
elements.eventTime.addEventListener("change", syncEndMinimum);
elements.eventEndDate.addEventListener("change", () => updateImageSelectionMode(true));
elements.eventEndDate.addEventListener("invalid", () => {
  if (elements.eventEndDate.value < elements.eventDate.value) {
    showToast("截止时间不能早于开始时间");
  }
});
elements.searchInput.addEventListener("input", (event) => handleSharedSearch(event.target));
elements.historySearchInput.addEventListener("input", (event) => handleSharedSearch(event.target));
[elements.searchInput, elements.historySearchInput].forEach((input) => {
  input.addEventListener("focus", renderSearchResults);
});
[elements.searchResults, elements.historySearchResults].forEach((panel) => {
  panel.addEventListener("click", (event) => {
    const item = event.target.closest("[data-event-id]");
    if (item) locateSearchResult(item.dataset.eventId);
  });
});
document.addEventListener("click", (event) => {
  if (!event.target.closest(".search-shell")) closeSearchResults();
});
document.querySelector(".event-overview").addEventListener("click", (event) => {
  const item = event.target.closest("[data-overview-event-id]");
  if (item) openEditor(item.dataset.overviewEventId);
});
elements.zoomControls.forEach((controls) => {
  controls.addEventListener("click", (event) => {
    const action = event.target.closest("[data-zoom-action]")?.dataset.zoomAction;
    if (action) updateManualZoom(action);
  });
});
window.addEventListener("resize", scheduleTimelineFit);
window.addEventListener("resize", scheduleEditorFit);
new ResizeObserver(scheduleTimelineFit).observe(elements.timeline.parentElement);
new ResizeObserver(scheduleTimelineFit).observe(elements.historyTimeline.parentElement);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) {
    syncCurrentDate();
    void lockLandscapeOrientation();
  }
});
elements.editorPage.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeEditor();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && elements.exportDialog.classList.contains("open")) {
    closeExportDialog();
  }
});

registerOfflineApp();
void initializeDurableStorage();
void lockLandscapeOrientation();
syncCurrentDate();
