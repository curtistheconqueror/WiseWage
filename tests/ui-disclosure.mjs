// Secondary actions now live in native disclosures. Exercise the real summary tap,
// not a forced DOM edit, so the UI tests keep proving that the controls are reachable.
export async function openDisclosure(page, id) {
  const panel = page.locator('#' + id);
  if (!(await panel.evaluate(e => e.open))) await panel.locator(':scope > summary').click();
}
