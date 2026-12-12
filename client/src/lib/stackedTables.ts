// Phones show each .data-table (or .stack-on-phone) row as a card (see index.css). Each cell then needs its column's
// name, which CSS cannot read from <thead>; this copies the header text onto the cells as
// data-label, and marks long cells (data-wide) and button cells (data-actions), for every table on
// the page, as tables render and change.

const ACTION_HEADER = /^(actions?|details|options|manage|open)$/i;
const WIDE_TEXT = 28;
/** Row-number columns add nothing on a card. */
const INDEX_HEADER = /^(#|no\.?|s\.? ?no\.?|sl\.? ?no\.?)$/i;

function setAttr(el: Element, name: string, value: string | null) {
  if (value === null) {
    if (el.hasAttribute(name)) el.removeAttribute(name);
  } else if (el.getAttribute(name) !== value) {
    el.setAttribute(name, value);
  }
}

function labelTable(table: HTMLTableElement) {
  const headRow = table.tHead?.rows[table.tHead.rows.length - 1];
  if (!headRow) return;
  const labels: string[] = [];
  for (const th of Array.from(headRow.cells)) {
    const text = (th.textContent || '').replace(/\s+/g, ' ').trim();
    for (let i = 0; i < th.colSpan; i++) labels.push(text);
  }
  const sections = [...Array.from(table.tBodies), ...(table.tFoot ? [table.tFoot] : [])];
  for (const section of sections) {
    for (const row of Array.from(section.rows)) {
      let col = 0;
      for (const cell of Array.from(row.cells)) {
        const header = cell.colSpan > 1 ? '' : labels[col] || '';
        // Buttons column: its own right-aligned row, without a label
        const actions = cell.colSpan === 1 && (!header || ACTION_HEADER.test(header)) && Boolean(cell.querySelector('button, a'));
        const label = actions ? '' : header;
        setAttr(cell, 'data-label', label || null);
        setAttr(cell, 'data-actions', actions ? '' : null);
        // Long text takes the card's full width instead of half
        setAttr(cell, 'data-wide', !actions && (cell.textContent || '').trim().length > WIDE_TEXT ? '' : null);
        setAttr(cell, 'data-index', INDEX_HEADER.test(header) ? '' : null);
        col += cell.colSpan;
      }
    }
  }
}

export function startStackedTables() {
  let queued = false;
  const run = () => {
    queued = false;
    document.querySelectorAll<HTMLTableElement>('table.data-table:not(.data-table-keep), table.stack-on-phone').forEach(labelTable);
  };
  const schedule = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(run);
  };
  // Attribute changes made here do not trigger the observer (childList only), so no loop
  new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true, characterData: true });
  schedule();
}
