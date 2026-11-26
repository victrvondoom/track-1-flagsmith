/**
 * What an agent sees. Perception reads ONLY the perception contract (`data-sl-*` attributes from
 * @splitlab/experiment) and visible text inside `[data-sl-copy]`. It deliberately has no access to the
 * served flag value: the agent reacts to the UI, not to the variant name. A unit test enforces that this
 * file never mentions the variant dataset key.
 */
import type { Page } from 'playwright';
import { ACTIONS, PERCEPTION, type Perception } from '@splitlab/experiment';

/** Attribute names handed into the page (the page script cannot import modules). */
const ATTRS = {
  field: PERCEPTION.field,
  needsKnowledge: PERCEPTION.needsKnowledge,
  step: PERCEPTION.step,
  copy: PERCEPTION.copy,
  planResult: PERCEPTION.planResult,
  exampleNotice: PERCEPTION.exampleNotice,
  action: PERCEPTION.action,
  createPlan: ACTIONS.createPlan,
};

/**
 * Plain-JS page script (kept as a string so bundlers cannot inject helpers that don't exist in the page).
 * Returns a Perception for the currently visible UI.
 */
export const PERCEIVE_SCRIPT = `(function (a) {
  function visible(el) {
    if (!el || !el.isConnected) return false;
    if (typeof el.checkVisibility === 'function') return el.checkVisibility();
    return el.offsetParent !== null;
  }
  function all(sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); }
  var fields = all('[' + a.field + ']').filter(visible);
  var empty = 0, emptyKnowledge = 0, prefilled = 0;
  fields.forEach(function (el) {
    var v = (el.value == null ? '' : String(el.value)).trim();
    if (v === '') {
      empty++;
      if (el.getAttribute(a.needsKnowledge) === 'true') emptyKnowledge++;
    } else {
      prefilled++;
    }
  });
  var stepIds = {};
  all('[' + a.step + ']').forEach(function (el) { stepIds[el.getAttribute(a.step)] = true; });
  var words = 0;
  all('[' + a.copy + ']').filter(visible).forEach(function (el) {
    var t = (el.innerText || el.textContent || '').trim();
    if (t) words += t.split(/\\s+/).length;
  });
  return {
    emptyFields: empty,
    emptyKnowledgeFields: emptyKnowledge,
    prefilledFields: prefilled,
    steps: Object.keys(stepIds).length,
    wordsToRead: words,
    hasExampleNotice: all('[' + a.exampleNotice + ']').some(visible),
    hasResultPreview: all('[' + a.planResult + ']').some(visible),
    hasCreateAction: all('[' + a.action + '="' + a.createPlan + '"]').some(visible)
  };
})`;

export async function perceive(page: Page): Promise<Perception> {
  return (await page.evaluate(`${PERCEIVE_SCRIPT}(${JSON.stringify(ATTRS)})`)) as Perception;
}
