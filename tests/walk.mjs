/* First-run setup shows one question a screen. This walks it, with the buttons a person
   uses, to the screen holding `sel`. Takes a page or a frame. */
export async function go(page, sel){
  for (let n = 0; n < 30; n++){
    if (await page.isVisible(sel)) return;
    const at = await page.evaluate(q => {
      const steps = [...document.querySelectorAll('#setup .wzstep')];
      const found = document.querySelector(q), want = found && found.closest('.wzstep');
      return { now: steps.findIndex(x => !x.classList.contains('hide')),
               want: want ? steps.indexOf(want) : steps.length - 1 };
    }, sel);
    if (at.want < at.now){ await page.click('#wzBack'); continue; }
    /* Nothing is pre-ticked, so a suite that does not care which days are worked answers
       Sunday to Thursday. */
    if (await page.isVisible('#sWorkDays') && !(await page.$('#sWorkDays button.on'))){
      for (const d of [0,1,2,3,4]) await page.click(`#sWorkDays button[data-w="${d}"]`);
    }
    await page.click('#wzNext');
  }
  throw new Error('the setup walkthrough never reached ' + sel);
}
