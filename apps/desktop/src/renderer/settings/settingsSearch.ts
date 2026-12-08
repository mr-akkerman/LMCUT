/// Search across the Settings pages.
///
/// Every page stays mounted (see SettingsPanel), so the search reads the
/// rendered text rather than a hand-kept keyword list that would drift from
/// the labels. A page's units are its top-level `.settings-section` cards;
/// inside a card that holds a table of rows (Keyboard), the rows are filtered
/// one by one. A miss is marked with `data-search-miss`, an attribute React
/// never writes, so a re-render cannot undo it and clearing the query is one
/// sweep.

const MISS = "data-search-miss";
const ROW_SELECTOR = ".keybindings-row";

export function normalizeQuery(query: string): string {
  return query.trim().toLowerCase();
}

function matches(el: Element, q: string): boolean {
  return (el.textContent ?? "").toLowerCase().includes(q);
}

function mark(el: Element, miss: boolean): void {
  if (miss) el.setAttribute(MISS, "");
  else el.removeAttribute(MISS);
}

/// The top-level section cards of a page: sections not nested in another.
function sectionsOf(pane: HTMLElement): Element[] {
  return [...pane.querySelectorAll(".settings-section")].filter(
    (s) => s.parentElement?.closest(".settings-section") === null,
  );
}

/// Filter one page and return how many units in it match. An empty query
/// clears every mark and counts nothing. A page whose own name matches shows
/// whole: searching "keyboard" means the Keyboard page.
export function applySettingsSearch(
  pane: HTMLElement,
  rawQuery: string,
  pageName: string,
): number {
  const q = normalizeQuery(rawQuery);
  const marked = pane.querySelectorAll(`[${MISS}]`);
  if (!q) {
    marked.forEach((el) => el.removeAttribute(MISS));
    return 0;
  }
  // The page's name and its header line both stand for the whole page.
  const header = pane.querySelector(".settings-page-header");
  const wholePage =
    pageName.toLowerCase().includes(q) || (header !== null && matches(header, q));
  const sections = sectionsOf(pane);
  if (sections.length === 0) {
    // A page that is not built from section cards counts as one unit.
    return wholePage || matches(pane, q) ? 1 : 0;
  }
  let count = 0;
  for (const section of sections) {
    const rows = [...section.querySelectorAll(ROW_SELECTOR)];
    const hitRows = wholePage ? rows : rows.filter((r) => matches(r, q));
    if (rows.length > 0 && hitRows.length > 0) {
      for (const r of rows) mark(r, !hitRows.includes(r));
      mark(section, false);
      count += hitRows.length;
      continue;
    }
    for (const r of rows) mark(r, false);
    const hit = wholePage || matches(section, q);
    mark(section, !hit);
    if (hit) count += 1;
  }
  return count;
}
