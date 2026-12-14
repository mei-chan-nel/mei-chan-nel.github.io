// Optional browser regression suite. Start preview_site.py, then run with Playwright installed.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test, { before, after } from 'node:test';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const axe = readFileSync(require.resolve(process.env.AXE_MODULE || 'axe-core/axe.min.js'), 'utf8');
const base = process.env.TERM_TEST_URL || 'http://127.0.0.1:8773';
const searchData = JSON.parse(readFileSync(new URL('../data/term-search.json', import.meta.url),'utf8'));
const termCount = Object.keys(searchData).length;
const questionTags = JSON.parse(readFileSync(new URL('../data/term-question-tags.json', import.meta.url),'utf8'));
const tagOrder = JSON.parse(readFileSync(new URL('../data/term-tag-list.json', import.meta.url),'utf8'));
const recommended = [...questionTags.center_style_seed_0005, ...questionTags.center_style_seed_0013].sort((a,b)=> {
  const weight = tag => questionTags.center_style_seed_0005.includes(tag) ? 1 : 0.5;
  return weight(b)-weight(a) || tagOrder.indexOf(a)-tagOrder.indexOf(b);
});
const readTags = ['改竄','公開鍵暗号方式'];
const unreadRecommendations = recommended.filter(tag=>!readTags.includes(tag));
let browser;
before(async()=>{browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH || '/usr/bin/chromium',headless:true,args:['--no-sandbox']})});
after(async()=>{await browser?.close()});
async function setup(seed={},viewport={width:1280,height:900}) {
  const context=await browser.newContext({viewport});
  context.setDefaultTimeout(10000);
  await context.route('**/*',route=>new URL(route.request().url()).origin===base?route.continue():route.abort());
  await context.addInitScript(seed=>{for(const [key,value] of Object.entries(seed)) localStorage.setItem(key,JSON.stringify(value))},seed);
  const page=await context.newPage();
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  return {context,page,errors};
}
async function alignArticleAtTop(page) {
  await page.locator('.term-reading-status').waitFor({state:'attached'});
  await page.evaluate(()=>{
    const top=document.querySelector('[data-term-article]').getBoundingClientRect().top;
    scrollTo({top:Math.ceil(scrollY+top),behavior:'instant'});
    dispatchEvent(new Event('scroll'));
  });
}
const visibleTags=page=>page.locator('#term-results > li:visible > a').allTextContents();
async function checkAxe(page) {
  await page.evaluate(axe);
  const violations=await page.evaluate(async()=> (await axe.run(document.querySelector('main'),{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa']}})).violations.map(v=>({id:v.id,nodes:v.nodes.map(n=>n.target)})));
  assert.deepEqual(violations,[]);
}

test('initial/focus/whitespace do not fetch on a metered connection; first input loads once and uses the latest input',async()=>{
  const {context,page,errors}=await setup();
  await context.addInitScript(() => Object.defineProperty(navigator, "connection", {value: {saveData: true}}));
  let requests=0,release;
  const gate=new Promise(resolve=>{release=resolve});
  await page.route('**/data/term-search.json',async route=>{requests++;await gate;await route.fulfill({json:searchData})});
  await page.goto(`${base}/terms/`);
  assert.equal((await visibleTags(page)).length,termCount);
  await page.locator('#term-search').focus();
  await page.locator('#term-search').fill('　 ');
  assert.equal(requests,0);
  const requested = page.waitForRequest('**/data/term-search.json');
  await page.locator('#term-search').fill('公開鍵');
  await requested;
  await page.waitForFunction(()=>document.querySelector('#term-search-message').textContent.includes('読み込んで'));
  await page.locator('#term-search').fill('ビット');
  assert.equal(requests,1);
  release();
  await page.waitForFunction(()=>document.querySelector('[data-term-count]').textContent.startsWith('検索結果'));
  assert.equal((await visibleTags(page))[0],'ビット');
  assert.ok(await page.locator('.term-search-excerpt:visible').count()>0);
  await page.locator('#term-search').fill('ＡＩ');
  assert.equal((await visibleTags(page))[0],'AI');
  await page.locator('#term-search').fill('');
  assert.equal((await visibleTags(page)).length,termCount);
  await page.getByRole('radio',{name:'未読',exact:true}).check();
  await page.locator('#term-search').fill('ビット');
  assert.equal(await page.getByRole('radio',{name:'すべて',exact:true}).isChecked(),true);
  assert.equal(requests,1);
  assert.deepEqual(errors,[]);
  await context.close();
});

test('failed/invalid search data keeps normal list usable and explicit retry succeeds',async()=>{
  const {context,page,errors}=await setup();
  let requests=0, release;
  const pending = new Promise(resolve => {release = resolve;});
  await page.route('**/data/term-search.json',async route=>{
    requests++;
    if (requests === 1) {
      await pending;
      return route.fulfill({status:503,body:'offline'});
    }
    return requests===2?route.fulfill({json:{}}):route.fulfill({json:searchData});
  });
  await page.goto(`${base}/terms/`);
  await page.locator('#term-search').fill('ビット');
  await page.waitForFunction(()=>document.querySelector('#term-search-message').textContent.includes('読み込んで'));
  release();
  await page.getByRole('button',{name:'検索データを再読み込み'}).waitFor();
  assert.equal((await visibleTags(page)).length,termCount);
  await page.getByRole('button',{name:'検索データを再読み込み'}).click();
  await page.waitForFunction(()=>document.querySelector('#term-search-message').textContent.includes('読み込めません'));
  await page.getByRole('button',{name:'検索データを再読み込み'}).click();
  await page.waitForFunction(()=>document.querySelector('[data-term-count]').textContent.startsWith('検索結果'));
  assert.equal((await visibleTags(page))[0],'ビット');
  assert.equal(requests,3);
  await page.locator('#term-search').fill('');
  assert.equal((await visibleTags(page)).length,termCount);
  assert.deepEqual(errors,[]);
  await context.close();
});

test('clearing input during load restores normal list after completion',async()=>{
  const {context,page}=await setup();
  let release;
  const gate=new Promise(resolve=>{release=resolve});
  await page.route('**/data/term-search.json',async route=>{await gate;await route.fulfill({json:searchData})});
  await page.goto(`${base}/terms/`);
  await page.locator('#term-search').fill('ビット');
  await page.waitForFunction(()=>document.querySelector('#term-search-message').textContent.includes('読み込んで'));
  await page.locator('#term-search').fill('');
  release();
  await page.waitForFunction(()=>document.querySelector('#term-results').getAttribute('aria-busy')==='false');
  assert.equal((await visibleTags(page)).length,termCount);
  assert.equal(await page.locator('#term-search-message').textContent(),'');
  await context.close();
});

const learning={v:1,q:{center_style_seed_0005:[10,0,0],center_style_seed_0013:[2,1,1],center_style_seed_0017:[3,3,1]}};
test('recommendation defaults, score order, eight combinations, and defaults on reopening',async()=>{
  const {context,page,errors}=await setup({'info1LearningRecord:v1':learning,'studyAtlasTerms:v1':{v:1,terms:{'改竄':{read:true,favorite:true},'公開鍵暗号方式':{read:true}}}});
  let searchRequests=0;
  page.on('request',request=>{if(request.url().endsWith('/term-search.json')) searchRequests++});
  await page.goto(`${base}/terms/`);
  await page.waitForFunction(count=>document.querySelector('[data-term-count]').textContent===`${count}件`,unreadRecommendations.length);
  assert.equal(await page.getByRole('radio',{name:'あなたへのおすすめ'}).isChecked(),true);
  assert.equal(await page.getByRole('radio',{name:'未読',exact:true}).isChecked(),true);
  assert.deepEqual(await visibleTags(page),unreadRecommendations);
  const expected={recommended:{all:recommended,unread:unreadRecommendations,read:recommended.filter(tag=>readTags.includes(tag)),favorite:['改竄']},all:{all:termCount,unread:termCount-2,read:2,favorite:1}};
  for(const [view,filters]of Object.entries(expected)) {
    await page.locator(`input[name="term-view"][value="${view}"]`).check();
    for(const [filter,result]of Object.entries(filters)) {
      await page.locator(`input[name="term-filter"][value="${filter}"]`).check();
      const tags=await visibleTags(page);
      if(Array.isArray(result)) assert.deepEqual(tags,result); else assert.equal(tags.length,result);
    }
  }
  await page.reload();
  await page.waitForFunction(count=>document.querySelector('[data-term-count]').textContent===`${count}件`,unreadRecommendations.length);
  assert.equal(await page.getByRole('radio',{name:'未読',exact:true}).isChecked(),true);
  assert.equal(await page.locator('#term-search').inputValue(),'');
  assert.equal(searchRequests,1);
  assert.deepEqual(errors,[]);
  await context.close();
});

test('recommendation fetch failure offers retry and normal list remains available without body data',async()=>{
  const {context,page}=await setup({'info1LearningRecord:v1':learning});
  let attempts=0;
  await page.route('**/data/term-question-tags.json',route=>++attempts===1?route.fulfill({status:500,body:'offline'}):route.continue());
  await page.goto(`${base}/terms/`);
  await page.getByRole('button',{name:'おすすめを再読み込み'}).waitFor();
  assert.equal((await visibleTags(page)).length,termCount);
  await page.getByRole('button',{name:'おすすめを再読み込み'}).click();
  await page.waitForFunction(count=>document.querySelector('[data-term-count]').textContent===`${count}件`,recommended.length);
  await page.getByRole('radio',{name:'用語一覧',exact:true}).check();
  assert.equal((await visibleTags(page)).length,termCount);
  await page.getByRole('radio',{name:'あなたへのおすすめ'}).check();
  await page.waitForFunction(count=>document.querySelector('[data-term-count]').textContent===`${count}件`,recommended.length);
  assert.equal(attempts,2);
  await context.close();
});

test('favorite keyboard toggle, independent read state, cross-tab sync, mobile layout and a11y',async()=>{
  const {context,page,errors}=await setup({}, {width:390,height:844});
  await page.goto(`${base}/terms/`);
  const favorite=page.getByRole('button',{name:'ビットをお気に入りに登録',exact:true});
  await favorite.focus();
  await page.keyboard.press('Space');
  await page.getByRole('button',{name:'ビットをお気に入りから解除',exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'ビットをお気に入りから解除',exact:true}).evaluate(node=>document.activeElement===node),true);
  const article=await context.newPage();
  await article.goto(`${base}/terms/bit/`);
  await article.getByRole('button',{name:'ビットをお気に入りから解除',exact:true}).waitFor();
  assert.equal(await article.locator('[data-term-read-status]').first().textContent(),'未読');
  await article.getByRole('button',{name:'ビットをお気に入りから解除',exact:true}).click();
  await page.getByRole('button',{name:'ビットをお気に入りに登録',exact:true}).waitFor();
  assert.equal(await article.locator('[data-term-read-status]').first().textContent(),'未読');
  await page.reload();
  assert.equal(await page.locator('li').filter({has:page.locator('a[href="./bit/"]')}).locator('.term-read-status').textContent(),'未読');
  await checkAxe(page);
  await checkAxe(article);
  for(const target of [page,article]) assert.equal(await target.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  assert.deepEqual(errors,[]);
  await context.close();
});

test('ten foreground seconds at the top edge OR 70% reach marks read; background time is excluded',async()=>{
  const {context,page,errors}=await setup();
  await page.clock.install();
  await page.goto(`${base}/terms/bit/`);
  await page.bringToFront();
  await page.clock.runFor(12000);
  assert.equal(await page.locator('[data-term-read-status]').first().textContent(),'未読');
  await alignArticleAtTop(page);
  await page.clock.runFor(5000);
  await page.evaluate(()=>{Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'});document.dispatchEvent(new Event('visibilitychange'))});
  await page.clock.runFor(30000);
  assert.equal(await page.locator('[data-term-read-status]').first().textContent(),'未読');
  await page.evaluate(()=>{Object.defineProperty(document,'visibilityState',{configurable:true,value:'visible'});document.dispatchEvent(new Event('visibilitychange'))});
  await page.clock.runFor(6500);
  assert.equal(await page.locator('[data-term-read-status]').first().textContent(),'既読');
  await page.goto(`${base}/terms/bps/`);
  await page.locator('.term-reading-status').waitFor({state:'attached'});
  await page.evaluate(()=>{
    const rect=document.querySelector('#term-explanation').getBoundingClientRect();
    scrollTo({top:scrollY+rect.top+rect.height*.72-innerHeight,behavior:'instant'});
    dispatchEvent(new Event('scroll'));
  });
  assert.equal(await page.locator('[data-term-read-status]').first().textContent(),'未読');
  for (const fraction of Array.from({length:25},(_,index)=>index*.04)) {
    await page.evaluate(fraction=>{
      const rect=document.querySelector('#term-explanation').getBoundingClientRect();
      scrollTo({top:scrollY+rect.top+rect.height*fraction,behavior:'instant'});
      dispatchEvent(new Event('scroll'));
    },fraction);
    await page.clock.runFor(40);
  }
  assert.equal(await page.locator('[data-term-read-status]').first().textContent(),'既読');
  await page.reload();
  assert.equal(await page.locator('[data-term-read-status]').first().textContent(),'既読');
  assert.deepEqual(errors,[]);
  await context.close();
});

test('excerpt bolds normalized matches and opens the matching explanation location',async()=>{
  const {context,page,errors}=await setup();
  await page.goto(`${base}/terms/`);
  assert.equal(await page.getByText('用語から探す',{exact:true}).count(),0);
  await page.locator('#term-search').fill('オーバーフロー');
  const snippet=page.locator('li').filter({has:page.locator('a[href^="./bit/"]')}).locator('.term-excerpt-link');
  await snippet.waitFor();
  assert.equal(await snippet.locator('strong').first().textContent(),'オーバーフロー');
  await snippet.hover();
  assert.equal(await snippet.evaluate(node=>getComputedStyle(node).textDecorationLine),'none');
  await snippet.click();
  await page.waitForURL('**/terms/bit/#term-find=*');
  const hit=page.locator('mark.term-search-hit').first();
  await hit.waitFor();
  assert.equal(await hit.textContent(),'オーバーフロー');
  assert.equal(await hit.evaluate(node=>getComputedStyle(node).outlineStyle),'none');
  assert.equal(await hit.evaluate(node=>{const r=node.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight}),true);
  assert.deepEqual(errors,[]);
  await context.close();
});

test('short article without scrolling, blocked storage, and no-JavaScript fallback',async()=>{
  const {context,page}=await setup({}, {width:1280,height:10000});
  await page.clock.install();
  await page.goto(`${base}/terms/bps/`);
  await page.bringToFront();
  await page.locator('.term-reading-status').waitFor({state:'attached'});
  await page.clock.runFor(1100);
  assert.equal(await page.locator('[data-term-read-status]').first().textContent(),'既読');
  await context.close();
  const blocked=await setup();
  await blocked.context.addInitScript(()=>Object.defineProperty(window,'localStorage',{get(){throw Error('disabled')}}));
  await blocked.page.goto(`${base}/terms/`);
  assert.equal((await visibleTags(blocked.page)).length,termCount);
  await blocked.page.getByRole('button',{name:'ビットをお気に入りに登録',exact:true}).click();
  await blocked.page.getByRole('button',{name:'ビットをお気に入りから解除',exact:true}).waitFor();
  assert.ok((await blocked.page.locator('[data-term-storage-message]').textContent()).includes('保存できません'));
  assert.deepEqual(blocked.errors,[]);
  await blocked.context.close();
  const staticContext=await browser.newContext({javaScriptEnabled:false});
  const staticPage=await staticContext.newPage();
  await staticPage.goto(`${base}/terms/`);
  assert.equal((await visibleTags(staticPage)).length,termCount);
  assert.equal(await staticPage.locator('[data-term-controls]').isVisible(),false);
  await staticContext.close();
});


test('read buttons toggle both ways, sync across tabs and keep manual unread during the current visit',async()=>{
  const {context,page}=await setup();
  await page.goto(`${base}/terms/`);
  await page.getByRole('button',{name:'ビットを既読にする',exact:true}).click();
  const article=await context.newPage();
  await article.clock.install();
  await article.goto(`${base}/terms/bit/`);
  await article.getByRole('button',{name:'ビットを未読に戻す',exact:true}).click();
  await article.clock.runFor(20000);
  assert.equal(await article.locator('[data-term-read-status]').first().textContent(),'未読');
  await page.getByRole('button',{name:'ビットを既読にする',exact:true}).waitFor();
  await article.reload();
  await alignArticleAtTop(article);
  await article.clock.runFor(11500);
  assert.equal(await article.locator('[data-term-read-status]').first().textContent(),'既読');
  await page.getByRole('button',{name:'ビットを未読に戻す',exact:true}).waitFor();
  await page.getByRole('radio',{name:'既読',exact:true}).check();
  await page.getByRole('button',{name:'ビットを未読に戻す',exact:true}).click();
  assert.equal((await visibleTags(page)).includes('ビット'),true);
  await page.getByRole('radio',{name:'既読',exact:true}).click();
  assert.equal((await visibleTags(page)).includes('ビット'),false);
  await page.getByRole('radio',{name:'未読',exact:true}).check();
  await page.getByRole('button',{name:'ビットを既読にする',exact:true}).click();
  assert.equal((await visibleTags(page)).includes('ビット'),true);
  await page.getByRole('radio',{name:'未読',exact:true}).click();
  assert.equal((await visibleTags(page)).includes('ビット'),false);
  await context.close();
});

test('search broadens on input and submit, clears search when scope changes, and Enter blurs except during IME composition',async()=>{
  const {context,page}=await setup();
  await page.goto(`${base}/terms/`);
  await page.getByRole('radio',{name:'あなたへのおすすめ',exact:true}).check();
  await page.getByRole('radio',{name:'既読',exact:true}).check();
  const search=page.locator('#term-search');
  await search.fill('オーバーフロー');
  await page.locator('.term-excerpt-link').waitFor();
  assert.equal(await page.getByRole('radio',{name:'用語一覧',exact:true}).isChecked(),true);
  assert.equal(await page.getByRole('radio',{name:'すべて',exact:true}).isChecked(),true);
  await page.getByRole('radio',{name:'既読',exact:true}).check();
  assert.equal((await visibleTags(page)).length,0);
  assert.equal(await search.inputValue(),'');
  await search.fill('オーバーフロー');
  await page.getByRole('radio',{name:'あなたへのおすすめ',exact:true}).check();
  assert.equal(await search.inputValue(),'');
  assert.equal(await page.getByRole('radio',{name:'あなたへのおすすめ',exact:true}).isChecked(),true);
  await search.fill('オーバーフロー');
  await search.focus();
  await search.evaluate(node=>node.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true})));
  assert.equal(await search.evaluate(node=>document.activeElement===node),true);
  await search.press('Enter');
  assert.equal(await search.evaluate(node=>document.activeElement===node),false);
  assert.equal((await visibleTags(page)).includes('ビット'),true);
  await context.close();
});


test('scope changes during delayed search loading keep the cleared query after completion',async()=>{
  const {context,page}=await setup();
  let release;
  const gate=new Promise(resolve=>{release=resolve});
  await page.route('**/data/term-search.json',async route=>{await gate;await route.fulfill({json:searchData})});
  await page.goto(`${base}/terms/`);
  await page.locator('#term-search').fill('ビット');
  await page.getByRole('radio',{name:'未読',exact:true}).check();
  assert.equal(await page.locator('#term-search').inputValue(),'');
  release();
  assert.equal((await visibleTags(page)).length,termCount);
  assert.equal(await page.getByRole('radio',{name:'未読',exact:true}).isChecked(),true);
  assert.equal(await page.locator('#term-search-message').textContent(),'');
  await context.close();
});


test('jumping to a lower match stays unread until 70% has actually appeared',async()=>{
  const {context,page}=await setup();
  await page.clock.install();
  await page.goto(`${base}/terms/bit/#term-find=${encodeURIComponent('オーバーフロー')}`);
  await page.bringToFront();
  await page.locator('mark.term-search-hit').first().waitFor();
  await page.clock.runFor(1500);
  await page.locator('.term-reading-status').first().waitFor({ state: 'attached' });
  assert.equal(await page.locator('[data-term-read-status]').first().textContent(),'未読');
  for(const fraction of [0,.12,.24,.36,.48,.6]) {
    await page.evaluate(fraction=>{
      const rect=document.querySelector('#term-explanation').getBoundingClientRect();
      scrollTo({top:scrollY+rect.top+rect.height*fraction,behavior:'instant'});
      dispatchEvent(new Event('scroll'));
    },fraction);
    await page.clock.runFor(40);
  }
  assert.equal(await page.locator('[data-term-read-status]').first().textContent(),'既読');
  await context.close();
});


test('initial view shows unread terms when recommendations are read or unavailable',async()=>{
  for (const noRecommendations of [false,true]) {
    const {context,page}=await setup({
      'info1LearningRecord:v1': noRecommendations?{v:1,q:{removed_question:[1,0,0]}}:learning,
      'studyAtlasTerms:v1':{v:1,terms:Object.fromEntries(recommended.map(tag=>[tag,{read:true}]))},
      'studyAtlasTermPreferences:v1':{view:'all',filter:'favorite'},
    });
    await page.goto(`${base}/terms/`);
    const expected=termCount-new Set(recommended).size;
    await page.waitForFunction(count=>document.querySelector('[data-term-count]').textContent===`${count}件`,expected);
    assert.equal(await page.locator('input[name="term-view"][value="all"]').isChecked(),true);
    assert.equal(await page.getByRole('radio',{name:'未読',exact:true}).isChecked(),true);
    await context.close();
  }
});

test('late recommendation loading does not override a search or an explicit view choice',async()=>{
  const {context,page}=await setup({'info1LearningRecord:v1':learning});
  let release;
  const gate=new Promise(resolve=>{release=resolve});
  await page.route('**/data/term-question-tags.json',async route=>{await gate;await route.continue()});
  await page.goto(`${base}/terms/`,{waitUntil:"domcontentloaded"});
  await page.locator('#term-search').fill('オーバーフロー');
  await page.locator('.term-excerpt-link').waitFor();
  const done=page.waitForResponse('**/data/term-question-tags.json');
  release();
  await (await done).finished();
  assert.equal(await page.getByRole('radio',{name:'用語一覧',exact:true}).isChecked(),true);
  assert.equal(await page.getByRole('radio',{name:'すべて',exact:true}).isChecked(),true);
  assert.equal(await page.locator('#term-search').inputValue(),'オーバーフロー');
  await context.close();
});

test('term practice runs the app only on demand, records answers once and preserves the next choices', async () => {
  const {context, page, errors} = await setup({}, {width:375,height:810});
  try {
    await page.emulateMedia({reducedMotion:'reduce'});
    let requests = 0, pools = 0, similar = 0;
    page.on("request", request => {
      if (request.url().endsWith("/completed_questions.json")) requests++;
      if (request.url().includes("/data/reader-pools/")) pools++;
      if (request.url().endsWith("/similar_questions_compact.json")) similar++;
    });
    await page.goto(base + '/terms/wi-fi/');
    const edge = page.locator('[data-term-article] + nav').first();
    const card = edge.locator('[data-reader-kind="app"]');
    await card.waitFor();
    assert.equal(await page.locator('[data-term-quiz], .term-practice-section').count(), 0);
    const choices = edge => edge.locator('a:not([data-reader-kind="app"])').evaluateAll(links =>
      links.map(link => [link.href, link.hasAttribute('data-reader-default')]));
    const original = await choices(edge);
    const url = new URL(await card.getAttribute('href'));
    const ids = url.searchParams.get('challenge').split(',');
    assert.equal(new Set(ids).size, 5);
    assert.ok(ids.every(id => questionTags[id].includes('Wi-Fi')));
    assert.equal(pools, 0);
    const pool = page.waitForRequest("**/data/reader-pools/*");
    await card.click();
    await pool;
    assert.equal(await page.locator("iframe[data-reader-app-frame]").count(), 0);
    assert.equal(requests, 0);
    await edge.evaluate(el => scrollBy({top:el.getBoundingClientRect().bottom + 20, behavior:'instant'}));
    await page.waitForURL(url.href);
    const frame = page.frameLocator('[data-reader-app-frame]').first();
    const next = page.locator('[data-reader-article="app"] + nav').first();
    assert.deepEqual(await choices(next), original);
    assert.equal(await next.locator('[data-reader-kind="app"]').count(), 0);
    const stems = new Set();
    for (let i = 0; i < 5; i++) {
      stems.add(await frame.locator('.stem').textContent());
      await frame.locator('.choice-button').first().click();
      if (i === 4) {
        assert.equal(await frame.locator('#readerContinueButton').innerText(), '次の用語へ');
        await frame.locator('#readerContinueButton').click();
        await page.waitForURL(original.find(([, primary]) => primary)[0]);
        await page.locator('[data-reader-article="app"]').evaluate(el => el.scrollIntoView({behavior:'instant'}));
        await page.waitForURL(url.href);
      }
      await frame.locator('#nextButton').click();
    }
    assert.equal(stems.size, 5);
    assert.deepEqual(await frame.locator('.finish-actions button:visible').allTextContents(),
      ['別の問題で挑戦する', '次の用語へ', '別の問題で挑戦する', '次の用語へ']);
    assert.equal(await frame.locator('#readerRetryNote').isVisible(), false);
    assert.match(await frame.locator('#summaryTitle').innerText(), /5問中/);
    const record = await page.evaluate(() => JSON.parse(localStorage.getItem('info1LearningRecord:v1')));
    assert.ok(ids.every(id => record.q[id][0] === 1));
    await frame.locator('#summaryMiddleRetryButton').click();
    await frame.locator('.choice-button').first().waitFor();
    const retryIds = new URL(page.url()).searchParams.get('challenge').split(',');
    assert.equal(new Set(retryIds).size, 5);
    assert.ok(retryIds.every(id => questionTags[id].includes('Wi-Fi')));
    assert.ok(!ids.includes(retryIds[0]));
    assert.deepEqual(await choices(next), original);
    for (let i = 0; i < 5; i++) {
      await frame.locator('.choice-button').first().click();
      await frame.locator('#nextButton').click();
    }
    const attempts = await page.evaluate(() => Object.values(JSON.parse(localStorage.getItem('info1LearningRecord:v1')).q)
      .reduce((total, row) => total + row[0], 0));
    assert.equal(attempts, 10);
    assert.equal(requests, 0);
    assert.equal(pools, 1);
    assert.equal(similar, 0);
    await frame.locator("#summaryRecordButton").click();
    await frame.locator("#recordView").waitFor();
    assert.equal(requests, 1);
    await frame.locator("#recordBackButton").click();
    await frame.locator('#finishButton').click();
    await page.waitForURL(original.find(([, primary]) => primary)[0]);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test('a reader challenge can be shorter than five and unmatched programming pages omit it', async () => {
  const {context, page, errors} = await setup();
  try {
    await page.emulateMedia({reducedMotion:'reduce'});
    for (const path of ['/LectureNote/programming-branch.html', '/archive/programming-matrices.html']) {
      await page.goto(base + path);
      const edge = page.locator('[data-reader-article] + nav').first();
      await edge.locator('[data-reader-default]').waitFor();
      assert.equal(await edge.locator('[data-reader-kind="app"]').count(), 0);
    }
    for (const path of ['/LectureNote/programming-functions.html', '/archive/programming-functions.html']) {
      await page.goto(base + path);
      const edge = page.locator('[data-reader-article] + nav').first();
      const card = edge.locator('[data-reader-kind="app"]');
      const primary = await edge.locator('[data-reader-default]').getAttribute('href');
      assert.match(await card.innerText(), /2問/);
      await card.click();
      await card.click();
      const frame = page.frameLocator('[data-reader-app-frame]').first();
      await frame.locator('.choice-button').first().waitFor();
      assert.match(await frame.locator('#statusBar').innerText(), /1\/2/);
      const lesson = path.startsWith('/LectureNote/');
      const first = await frame.locator('.stem').innerText();
      for (let i = 0; i < 2; i++) {
        await frame.locator('.choice-button').first().click();
        await frame.locator('#nextButton').click();
      }
      await frame.locator('#readerRetryNote').waitFor();
      assert.equal(await frame.locator('#summaryMiddleFinishButton').innerText(), lesson ? '次の講義ノートへ' : '次の解説動画へ');
      await frame.locator('#retryButton').click();
      await frame.locator('.choice-button').first().waitFor();
      assert.notEqual(await frame.locator('.stem').innerText(), first);
      const after = page.locator('[data-reader-article="app"] + nav').first();
      assert.equal(await after.locator('[data-reader-default]').getAttribute('href'), primary);
      await after.evaluate(el => scrollBy({top:el.getBoundingClientRect().bottom + 20,behavior:'instant'}));
      await page.waitForURL(primary);
    }
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test('search title and excerpt entries still continue when paint and ranking notifications stall', async () => {
  for (const link of ['a[href^="./bit/"]', '.term-excerpt-link']) {
    const { context, page, errors } = await setup({}, { width: 390, height: 844 });
    try {
      await context.addInitScript(() => {
        window.PerformanceObserver = class {
          static supportedEntryTypes = ["paint"];
          observe() {}
          disconnect() {}
        };
        const OriginalWorker = window.Worker;
        window.Worker = class extends OriginalWorker {
          postMessage() {}
        };
      });
      await page.goto(base + "/terms/");
      await page.locator('#term-search').fill('オーバーフロー');
      const result = page.locator('#term-results li').filter({ has: page.locator('a[href^="./bit/"]') });
      await result.locator('.term-excerpt-link').waitFor();
      await result.locator(link).first().click();
      await page.waitForURL('**/terms/bit/#term-find=*');
      await page.locator('mark.term-search-hit').first().waitFor();

      const documentId = await page.evaluate(() => (window.searchReaderTest = crypto.randomUUID()));
      await page.evaluate(() => scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
      const next = page.locator('.term-following-article').first();
      await next.waitFor({ state: "attached" });
      const tag = await next.locator("[data-term-page-state]").getAttribute("data-term-page-state");
      const target = await page.evaluate(key => window.StudyAtlasTermGuides[key].url, tag);
      await next.evaluate(article => {
        // The preview can still be translated and scaled. Scroll to the full article's layout position.
        const top = article.offsetParent.getBoundingClientRect().top + article.offsetTop;
        scrollBy({ top: top - 75, behavior: "instant" });
      });
      await page.waitForURL(base + target);
      assert.equal(await page.evaluate(() => window.searchReaderTest), documentId);
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  }
});

const rankingKey = "studyAtlasGlobalTermRanking:v1";
const statsRoute = "**/rest/v1/rpc/get_question_stats";
const nextTermCard = page => page.locator(".term-reading-status [data-reader-default]").first();

test("term cards do not wait for aggregate statistics and reuse a complete ranking on reload", async () => {
  const {context, page, errors} = await setup();
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let calls = 0;
  try {
    await context.route(statsRoute, async route => {
      calls++;
      await gate;
      const ids = route.request().postDataJSON().p_ids;
      const questions = Object.fromEntries(ids.map(id => [id, {attempts: 10, correct: 4}]));
      await route.fulfill({json: {questions}, headers: {"access-control-allow-origin": "*"}});
    });
    await page.goto(base + "/terms/ai/");
    const card = nextTermCard(page);
    await page.locator(".term-reading-status").first().waitFor({state: "attached"});
    await card.waitFor({state: "attached", timeout: 2500});
    const initial = await card.getAttribute("href");
    assert.equal(await page.evaluate(key => localStorage.getItem(key), rankingKey), null);
    release();
    await page.waitForFunction(key => localStorage.getItem(key), rankingKey);
    const cached = await page.evaluate(key => JSON.parse(localStorage.getItem(key)), rankingKey);
    assert.deepEqual(Object.keys(cached).sort(), ["order", "savedAt"]);
    assert.equal(await card.getAttribute("href"), initial);
    const fetched = calls;
    assert.ok(fetched > 0);
    await page.reload();
    await card.waitFor({state: "attached"});
    const expected = await page.evaluate(order => window.StudyAtlasTermGuides[order.find(tag => tag !== "AI")].url, cached.order);
    assert.equal(new URL(await card.getAttribute("href")).pathname, expected);
    await page.waitForLoadState("networkidle");
    assert.equal(calls, fetched);
    assert.deepEqual(errors, []);
  } finally {
    release();
    await context.close();
  }
});

test("a stale ranking remains usable after a partial refresh", async () => {
  const stale = {order: ["2進数"], savedAt: Date.now() - 23 * 3600000};
  const {context, page, errors} = await setup({[rankingKey]: stale});
  try {
    await context.addInitScript(() => {
      window.Worker = class extends Worker {
        constructor(...args) {
          super(...args);
          this.addEventListener("message", ({data}) => {
            if (data.type === "global") window.refreshResult = data;
          });
        }
      };
    });
    let calls = 0;
    await context.route(statsRoute, route => {
      if (++calls === 2) return route.abort();
      const id = route.request().postDataJSON().p_ids[0];
      return route.fulfill({json: {questions: {[id]: {attempts: 3, correct: 1}}},
        headers: {"access-control-allow-origin": "*"}});
    });
    await page.goto(base + "/terms/ai/");
    assert.equal(new URL(await nextTermCard(page).getAttribute("href")).pathname, "/terms/binary/");
    await page.waitForFunction(() => window.refreshResult?.order.length > 0);
    assert.equal(await page.evaluate(() => window.refreshResult.complete), false);
    assert.deepEqual(await page.evaluate(key => JSON.parse(localStorage.getItem(key)), rankingKey), stale);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("personal mistakes outrank the fresh aggregate cache without another stats request", async () => {
  const {context, page, errors} = await setup({
    [rankingKey]: {order: ["2進数"], savedAt: Date.now()},
    "info1LearningRecord:v1": {v: 1, q: {center_style_seed_0005: [1, 0, 0]}},
  });
  try {
    let calls = 0, tags = 0;
    await context.route("**/data/term-question-tags.json", route => { tags++; return route.continue(); });
    await context.route(statsRoute, route => { calls++; return route.abort(); });
    await page.goto(base + "/terms/ai/");
    const path = new URL(await nextTermCard(page).getAttribute("href")).pathname;
    assert.ok(["/terms/hash-value/", "/terms/tampering/"].includes(path), path);
    await page.waitForLoadState("networkidle");
    assert.equal(calls, 0);
    assert.equal(tags, 1);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("broken ranking storage does not block reading or cause an uncaught write error", async () => {
  const {context, page, errors} = await setup();
  try {
    await context.addInitScript(key => {
      localStorage.setItem(key, "{");
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function (name, value) {
        if (name === key) {
          window.rankingWriteAttempted = true;
          throw new DOMException("Storage full", "QuotaExceededError");
        }
        return original.call(this, name, value);
      };
    }, rankingKey);
    await context.route(statsRoute, route => {
      const id = route.request().postDataJSON().p_ids[0];
      return route.fulfill({json: {questions: {[id]: {attempts: 3, correct: 1}}},
        headers: {"access-control-allow-origin": "*"}});
    });
    await page.goto(base + "/terms/ai/");
    await page.waitForFunction(() => window.rankingWriteAttempted);
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    await page.locator(".term-following-article").first().waitFor({state: "attached"});
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

for (const kind of ["lab", "app"]) {
  test(`embedded ${kind} is usable before the ad script finishes`, async () => {
    const {context, page, errors} = await setup({}, {width: 375, height: 812});
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    try {
      let waiting = false;
      await page.route("**/pagead/js/adsbygoogle.js*", async route => {
        if (route.request().frame() === page.mainFrame()) return route.abort();
        waiting = true;
        await gate;
        await route.abort();
      });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto(base + "/terms/binary/");
      const choice = page.locator(`.term-reading-status [data-reader-kind="${kind}"]`).first();
      await choice.click();
      await choice.click();
      const frame = page.locator(".atlas-reader-frame iframe[data-ready]").first();
      await frame.waitFor();
      const content = frame.contentFrame();
      if (kind === "lab") {
        const input = content.locator("#number-input");
        await input.click();
        await input.fill("31");
        assert.equal(await input.inputValue(), "31");
        await content.locator(".convert-button").click();
        await content.locator("#assembly").getByText("11111", {exact: false}).first().waitFor();
      } else {
        await content.locator(".choice-button").first().click();
        await content.locator("#resultPanel").waitFor();
      }
      assert.ok(waiting);
      assert.equal(await frame.evaluate(f => f.contentDocument.readyState), "interactive");
      release();
      await page.waitForFunction(() => document.querySelector(".atlas-reader-frame iframe")?.contentDocument.readyState === "complete");
      assert.equal(await content.locator('base[target="_top"]').count(), 1);
      assert.deepEqual(errors, []);
    } finally {
      release();
      await context.close();
    }
  });
}

test("shared stats skip record views, reuse app counts on the map and in the ranking worker, and add submitted answers without another read", async () => {
  const {context, page, errors} = await setup();
  const reads = [], writes = [];
  let similar = 0;
  try {
    page.on("request", req => {
      if (req.url().includes("similar_questions_compact.json")) similar++;
    });
    await context.route(statsRoute, route => {
      const ids = route.request().postDataJSON().p_ids;
      reads.push(ids);
      const questions = Object.fromEntries(ids.map(id => [id, {attempts: 4, correct: 2, choices: {a: 4}}]));
      return route.fulfill({json: {questions}, headers: {"access-control-allow-origin": "*"}});
    });
    await context.route("**/rest/v1/rpc/record_quiz_results", route => {
      writes.push(route.request().postDataJSON());
      return route.fulfill({json: {}, headers: {"access-control-allow-origin": "*"}});
    });
    const app = base + "/info1-quiz-app/app/";
    await page.goto(app + "?view=record");
    await page.waitForLoadState("networkidle");
    assert.equal(reads.length, 0);
    await page.goto(app);
    await page.waitForLoadState("networkidle");
    assert.ok(reads.length > 0);
    assert.ok(reads.every(batch => batch.length > 0 && batch.length <= 200));
    const all = reads.flat();
    assert.equal(new Set(all).size, all.length);
    reads.length = 0;
    await page.goto(base + "/lab/question-map/");
    await page.locator("#map-status").waitFor({state: "hidden"});
    await page.locator("#score-global").evaluate(button => button.click());
    await page.locator("#score-global[aria-busy]").waitFor({state: "detached"});
    assert.ok(await page.locator("#score-retry").isHidden());
    await page.goto(base + "/terms/ai/");
    await page.waitForFunction(key => localStorage.getItem(key), rankingKey);
    assert.equal(reads.length, 0);
    await page.goto(app + "?challenge=" + all[0]);
    await page.locator(".choice-button").first().click();
    const submitted = page.waitForResponse("**/rest/v1/rpc/record_quiz_results");
    await page.locator("#nextButton").click();
    await submitted;
    const [answer] = writes[0].p_responses;
    await page.waitForFunction(async id => {
      const stats = await import("/assets/question-stats.mjs");
      const {records} = await stats.readQuestionStats([id]);
      return records.get(id)?.attempts === 5;
    }, all[0]);
    const counts = await page.evaluate(async id => {
      const stats = await import("/assets/question-stats.mjs");
      return (await stats.readQuestionStats([id])).records.get(id);
    }, all[0]);
    assert.equal(counts.correct, 2 + Number(answer.isCorrect));
    assert.equal(counts.choices[answer.selectedChoiceId], 1);
    assert.deepEqual(reads, []);
    assert.equal(writes.length, 1);
    assert.equal(similar, 0);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("shared stats survive blocked storage and a failed submission without an extra read or increment", async () => {
  const { context, page, errors } = await setup();
  let reads = 0, writes = 0;
  const id = "center_style_seed_0005";
  try {
    await context.addInitScript(() => {
      Object.defineProperty(window, "indexedDB", { get() { throw Error("blocked"); } });
      Object.defineProperty(navigator, "locks", { value: undefined });
    });
    await context.route(statsRoute, route => {
      reads++;
      return route.fulfill({json: {questions: {}}, headers: {"access-control-allow-origin": "*"}});
    });
    await context.route("**/rest/v1/rpc/record_quiz_results", route => {
      writes++;
      return route.fulfill({status: 503, json: {}, headers: {"access-control-allow-origin": "*"}});
    });
    await page.goto(base + "/info1-quiz-app/app/?challenge=" + id);
    await page.locator(".choice-button").first().click();
    const failed = page.waitForEvent("console", msg => msg.text().includes("回答結果の送信を確認できませんでした"));
    await page.locator("#nextButton").click();
    await failed;
    const counts = await page.evaluate(async id => {
      const stats = await import("/assets/question-stats.mjs");
      const before = await stats.readQuestionStats([id]);
      await stats.applySubmittedAnswers([{ questionId: id, selectedChoiceId: "x", isCorrect: true }], Date.now());
      const after = await stats.readQuestionStats([id]);
      return [before.records.get(id).attempts, after.records.get(id).attempts];
    }, id);
    assert.deepEqual(counts, [0, 1]);
    assert.equal(reads, 1);
    assert.equal(writes, 1);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("shared stats expire per question, deduplicate concurrent reads and survive a failed refresh", async () => {
  const {context, page} = await setup();
  try {
    await page.goto(base + "/");
    const calls = await page.evaluate(async () => {
      const { readQuestionStats, applySubmittedAnswers } = await import("/assets/question-stats.mjs");
      const start = Date.now();
      let minutes = 0;
      Date.now = () => start + minutes * 60000;
      const calls = [];
      const read = (ids, options) => readQuestionStats(ids, {fetchImpl: async (_, init) => {
        const batch = JSON.parse(init.body).p_ids;
        calls.push(batch);
        return Response.json({questions: {}});
      }, ...options});
      await Promise.all([read(["a", "b"]), read(["b", "a"])]);
      minutes = 6;
      await read(["a", "b"]);
      await read(["a"], {detail: true});
      minutes = 1379;
      await applySubmittedAnswers([{questionId: "a", selectedChoiceId: "x", isCorrect: true}], Date.now());
      const before = await read(["a", "b", "c"], {detail: true});
      if (before.records.get("a").choices.x !== 1) throw Error("Local addition missing");
      minutes = 1380;
      const failed = await read(["a", "b"], {partial: true, fetchImpl: async () => Response.error()});
      if (failed.complete) throw Error("A failed refresh must not be marked complete");
      let cached;
      const retry = read(["a", "b", "c"], {onCached: rows => { cached = rows; }});
      await retry;
      if (cached?.get("a")?.choices?.x !== 1) throw Error("A failed refresh removed the stale snapshot");
      return calls;
    });
    assert.deepEqual(calls, [["a", "b"], ["c"], ["a", "b"]]);
  } finally {
    await context.close();
  }
});

test("record summaries only need the field index until the learner opens a question list", async () => {
  const {context, page, errors} = await setup({
    "info1LearningRecord:v1": { v: 1, q: {center_style_seed_0005: [1, 1, 1, 1, "1", 1]}, d: [] },
  });
  const requests = [];
  try {
    page.on("request", r => requests.push(new URL(r.url()).pathname));
    await page.goto(base + "/info1-quiz-app/app/?view=record");
    await page.locator('#recordView[aria-busy="false"]').waitFor();
    assert.match(await page.locator("#recordMetrics").innerText(), /1\/[1-9]\d+/);
    assert.equal(requests.filter(p => p.endsWith("/record-index.json")).length, 1);
    assert.ok(!requests.some(p => /completed_questions|similar_questions|term-guides|get_question_stats/.test(p)));
    await page.locator("#checkedQuestionsButton").click();
    await page.locator("#checkedView").waitFor();
    assert.equal(requests.filter(p => p.endsWith("/completed_questions.json")).length, 1);
    assert.ok(!requests.some(p => p.endsWith("/get_question_stats")));
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("record index failure falls back to the catalog without starting a stats download", async () => {
  const {context, page, errors} = await setup();
  const reads = [];
  try {
    await context.route("**/record-index.json", route => route.abort());
    await context.route(statsRoute, route => {
      reads.push(route.request().postDataJSON().p_ids);
      return route.fulfill({json: {questions: {}}, headers: {"access-control-allow-origin":"*"}});
    });
    await page.goto(base + "/info1-quiz-app/app/?view=record");
    await page.locator('#recordView[aria-busy="false"]').waitFor();
    assert.match(await page.locator("#recordMetrics").innerText(), /0\/[1-9]\d+/);
    assert.equal(reads.length, 0);
    const stats = page.waitForRequest(statsRoute);
    await page.locator("#recordBackButton").click();
    await stats;
    assert.ok(await page.locator("#startButton").isEnabled());
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("first visit warms the catalog and recommendation inputs; a slow refresh never blocks the next card or search", async () => {
  const {context, page, errors} = await setup();
  const stats = [], json = [];
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  try {
    await context.route(statsRoute, route => {
      const ids = route.request().postDataJSON().p_ids;
      stats.push(...ids);
      const questions = Object.fromEntries(ids.map(id => [id, {attempts: 4, correct: 1}]));
      return route.fulfill({json: {questions}, headers: {"access-control-allow-origin": "*"}});
    });
    page.on("request", request => {
      const path = new URL(request.url()).pathname;
      if (/completed_questions|term-search|term-question-tags|reader-questions/.test(path)) json.push(path);
    });
    await page.goto(base + "/");
    await page.waitForFunction(() => localStorage.getItem("studyAtlasWarm:v1"));
    await page.waitForLoadState("networkidle");
    assert.ok(stats.length > 1000);
    assert.equal(new Set(stats).size, stats.length);
    assert.equal(json.length, 4);
    const count = stats.length;
    await page.goto(base + "/terms/");
    await page.locator("#term-search").fill("ビット");
    await page.locator(".term-search-excerpt:visible").first().waitFor();
    await page.goto(base + "/terms/ai/");
    await nextTermCard(page).waitFor({state: "attached"});
    assert.equal(json.length, 4);
    assert.equal(stats.length, count);
    await page.evaluate(async () => {
      const cache = await caches.open("study-atlas-reader-v1");
      for (const req of await cache.keys()) {
        const response = await cache.match(req);
        await cache.put(req, new Response(await response.text(), {headers: {"x-study-checked": "1"}}));
      }
    });
    await context.route("**/data/reader-questions.json*", async route => { await gate; await route.abort(); });
    await context.route("**/data/term-search.json", async route => { await gate; await route.abort(); });
    const checkingCards = page.waitForRequest("**/data/reader-questions.json*");
    await page.goto(base + "/terms/binary/");
    await checkingCards;
    await page.locator('.term-reading-status [data-reader-kind="app"]').first().waitFor({state: "attached", timeout: 2000});
    const checkingSearch = page.waitForRequest("**/data/term-search.json");
    await page.goto(base + "/terms/");
    await page.locator("#term-search").fill("ビット");
    await checkingSearch;
    await page.locator(".term-search-excerpt:visible").first().waitFor({timeout: 2000});
    assert.deepEqual(errors, []);
  } finally {
    release();
    await context.close();
  }
});
