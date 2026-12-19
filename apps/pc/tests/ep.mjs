/**
 * Playwright helpers for Element Plus ElSelect and ElCheckbox.
 */
export async function selectEp(page, trigger, target) {
  const box = typeof trigger === "string" ? page.getByTestId(trigger) : trigger;
  const wrapper = box.locator(".el-select__wrapper");
  const clickable = (await wrapper.count()) > 0 ? wrapper.first() : box;
  await clickable.scrollIntoViewIfNeeded();
  await clickable.click();
  const items = page.locator(".el-select-dropdown__item:visible");
  await items.first().waitFor({ state: "visible", timeout: 6000 });
  if (typeof target === "object" && target !== null && "index" in target) {
    await items.nth(target.index).click();
  } else if (target instanceof RegExp) {
    await items.filter({ hasText: target }).first().click();
  } else {
    const exact = items.filter({ hasText: new RegExp(`^\\s*${String(target).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`) });
    if ((await exact.count()) > 0) await exact.first().click();
    else await items.filter({ hasText: String(target) }).first().click();
  }
}

export async function setEpCheckbox(page, label, checked) {
  const cb = page.locator(".el-checkbox", { hasText: label }).first();
  const input = cb.locator("input[type='checkbox']");
  const current = await input.isChecked();
  if (current !== checked) {
    await cb.click();
  }
}

export async function openCollapse(page, selector) {
  const header = page.locator(selector).first();
  if ((await header.getAttribute("aria-expanded")) !== "true")
    await header.click();
}
