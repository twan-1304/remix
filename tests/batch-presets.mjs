// Serve the repo locally, then run with Playwright and Chromium installed:
// node tests/batch-presets.mjs http://127.0.0.1:3000
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
const {chromium}=createRequire(import.meta.url)('playwright');
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
try{
 const page=await browser.newPage({viewport:{width:1536,height:960}});
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.goto(process.argv[2]||'http://127.0.0.1:3000');
 await page.getByRole('button',{name:'Skip for now'}).click();
 const action=name=>page.locator(`[data-action="${name}"]`).first().click();
 const selectFile=name=>page.getByRole('button',{name:'Preview '+name,exact:true}).click();
 const tab=name=>page.locator(`[data-tab="${name}"]`).click();
 const closeQueue=()=>page.getByRole('button',{name:'Close dialog',exact:true}).click();
 const viewQueue=()=>page.locator('.render-queue-toggle').click();
 const applyJpg=()=>page.locator('[data-preset]').filter({hasText:'Fixture JPG'}).click();
 async function add(specs){
  const files=[];
  for(const [name,mimeType,width,height] of specs){
   const uri=await page.evaluate(([type,w,h])=>{
    const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
    const ctx=canvas.getContext('2d');ctx.fillStyle='#417de2';ctx.fillRect(1,1,w-2,h-2);
    return canvas.toDataURL(type);
   },[mimeType,width,height]);
   files.push({name,mimeType,buffer:Buffer.from(uri.split(',')[1],'base64')});
  }
  await action('import');
  await page.locator('#media-files').setInputFiles(files);
  await page.getByRole('button',{name:'Preview '+files.at(-1).name,exact:true}).waitFor();
 }
 async function processBatch(count){
  await page.locator('[data-dialog="process-demo"]').click();
  await page.waitForFunction(n=>document.querySelector('#render-queue-state')?.textContent===n+' complete',count);
  await viewQueue();
 }
 async function checkOutputs(expected){
  const rows=page.locator('.queue-row');
  assert.equal(await rows.count(),expected.length);
  for(const [i,[source,format,width,height]] of expected.entries()){
   const row=rows.nth(i);
   assert.equal(await row.locator('strong').textContent(),source);
   assert.equal(await row.locator('.queue-info > small').first().textContent(),`${width} × ${height} · ${format}`);
   const [download]=await Promise.all([page.waitForEvent('download'),row.locator('[data-download]').click()]);
   const ext={JPEG:'jpg',PNG:'png',WebP:'webp'}[format];
   assert.equal(download.suggestedFilename(),source.replace(/\.[^.]+$/,'')+'-remix.'+ext);
   const bytes=await readFile(await download.path());
   const signature=Buffer.from({JPEG:'ffd8ff',PNG:'89504e470d0a1a0a',WebP:'52494646'}[format],'hex');
   if(format==='WebP')assert.equal(bytes.toString('ascii',8,12),'WEBP');
   assert.ok(bytes.subarray(0,signature.length).equals(signature),download.suggestedFilename());
   const size=await page.evaluate(async data=>{
    const bitmap=await createImageBitmap(new Blob([Uint8Array.from(atob(data),c=>c.charCodeAt(0))]));
    return [bitmap.width,bitmap.height];
   },bytes.toString('base64'));
   assert.deepEqual(size,[width,height]);
  }
 }
 const wide='fixture-wide.png',tall='fixture-tall.jpg',tile='fixture-tile.webp',late='fixture-late.png';
 await add([[wide,'image/png',80,40],[tall,'image/jpeg',40,80],[tile,'image/webp',60,60]]);
 await action('enqueue');await closeQueue();
 await selectFile(tall);await selectFile(wide);
 await tab('presets');await action('new-preset');
 await page.locator('#preset-name').fill('Fixture JPG');
 await page.locator('#preset-format').selectOption('JPEG');
 await page.locator('#preset-width').fill('40');await page.locator('#preset-height').fill('40');
 await page.locator('[form="preset-form"]').click();
 await applyJpg();
 await add([[late,'image/png',90,30]]);
 await action('enqueue');
 const allJpg=[[wide,'JPEG',40,20],[tall,'JPEG',20,40],[tile,'JPEG',40,40],[late,'JPEG',39,13]];
 await processBatch(4);await checkOutputs(allJpg);await closeQueue();

 await selectFile(tall);await tab('inspector');
 await page.locator('[data-setting="format"]').selectOption('PNG');
 await selectFile(tile);
 await page.locator('[data-setting="quality"]').press('End');
 await page.locator('[data-setting="quality"]').press('ArrowLeft');
 await tab('presets');await page.locator('[data-preset="quality"]').click();
 await tab('inspector');
 assert.equal(await page.locator('[data-setting="quality"]').inputValue(),'99');
 assert.equal(await page.locator('[data-setting="format"]').inputValue(),'JPEG');
 await viewQueue();
 assert.equal(await page.locator('.queue-row [data-download]').count(),0);
 await processBatch(4);
 await checkOutputs([[wide,'JPEG',80,40],[tall,'PNG',40,80],[tile,'JPEG',60,60],[late,'JPEG',90,30]]);
 await closeQueue();

 await selectFile(tall);
 await page.getByRole('button',{name:'Use batch defaults'}).click();
 assert.equal(await page.locator('[data-preview-download]').count(),0);
 await action('convert-one');
 await page.locator('[data-preview-download]').waitFor();
 await tab('presets');await applyJpg();
 assert.equal(await page.locator('[data-preview-download]').count(),0);
 await viewQueue();await processBatch(4);await checkOutputs(allJpg);
 // Dispatch both user actions in one turn, before the first worker can reply.
 await page.evaluate(()=>{
  document.querySelector('[data-dialog="process-demo"]').click();
  document.querySelector('[data-preset="web"]').click();
 });
 await page.waitForFunction(()=>document.querySelector('#render-queue-state')?.textContent==='3 complete');
 await viewQueue();
 const first=page.locator('.queue-row').first();
 assert.equal(await first.locator('[data-queue-status]').textContent(),'Ready to process');
 assert.equal(await first.locator('[data-download]').count(),0);
 await processBatch(4);
 await checkOutputs([[wide,'WebP',80,40],[tall,'WebP',40,80],[tile,'WebP',60,60],[late,'WebP',90,30]]);
 assert.deepEqual(errors,[]);
 console.log('PASS batch presets: mixed sources, late imports, field overrides, reset, preview invalidation, retry, downloaded signatures and dimensions.');
}finally{await browser.close();}
