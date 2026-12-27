import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile, unlink} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {launch} from './launch.js';

test('standalone player works offline and returns an unchanged project after a remix',async t=>{
  const browser=await launch();
  t.after(()=>browser.close());
  const context=await browser.newContext({offline:true});
  const errors=[];
  const external=[];
  context.on('request',req=>{ if (/^https?:/.test(req.url())) external.push(req.url()); });
  context.on('page',page=>{
    page.on('pageerror',error=>errors.push(error.message));
    page.setDefaultTimeout(12_000);
  });
  const page=await context.newPage();
  await page.goto(new URL('../dist/Pulseforge.html',import.meta.url).href);
  await page.locator('#rename').click();
  const title='R&B <studio> </script> $& 🎶';
  await page.locator('#modal-body input').fill(title);
  await page.locator('#modal-body button').click();
  await page.locator('#bpm').fill('240');
  await page.locator('#bpm').press('Enter');
  await page.locator('[data-open=export]').click();
  await page.getByRole('radio',{name:/HTML/}).click();
  const [file]=await Promise.all([
    page.waitForEvent('download'),page.locator('.pf-export [type=submit]').click(),
  ]);
  assert.match(file.suggestedFilename(),/\.html$/);
  const player=await context.newPage();
  await player.setViewportSize({width:340,height:780});
  const saved=(await file.path())+'.html';
  await file.saveAs(saved);
  t.after(()=>unlink(saved).catch(()=>{}));
  await player.goto(pathToFileURL(saved).href);
  assert.equal(await player.locator('#tracks button').count(),8,errors.join(', '));
  assert.equal(await player.evaluate(()=>document.body.scrollWidth),340);
  const initial=JSON.parse(await player.locator('#packet').textContent());
  assert.equal(initial.project.title,title);
  assert.equal(initial.mode,'pattern');
  await player.locator('#tracks button').first().click();
  assert.equal(await player.locator('#tracks button').first().getAttribute('aria-pressed'),'false');
  await player.locator('#loop').click();
  await player.locator('#play').click();
  await player.waitForSelector('#play[aria-label="暂停"]');
  await player.waitForSelector('#play[aria-label="播放"]');
  await player.locator('#play').click();
  await player.waitForSelector('#tracks .hit');
  await player.locator('#play').click();
  const [json]=await Promise.all([player.waitForEvent('download'),player.locator('#remix').click()]);
  assert.deepEqual(JSON.parse(await readFile(await json.path(),'utf8')),initial.project);
  assert.deepEqual(errors,[]);
  assert.deepEqual(external,[]);
});
