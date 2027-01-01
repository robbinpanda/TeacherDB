import { test, expect } from "@playwright/test";
import { createServer } from "node:http";
import { zipEntry } from "../helpers/zip-entry.mjs";
import { once } from "node:events";
import { jpegPagesToPdf } from "../../lib/image-paper.ts";
import sharp from "sharp";

test.use({ extraHTTPHeaders: { "oai-authenticated-user-id": "compat-import" } });

async function fixture(name, count = 1) {
  const svg = '<svg width="600" height="800" xmlns="http://www.w3.org/2000/svg"><rect width="600" height="800" fill="white"/><text x="30" y="50" font-size="24">1. Solve x + 1 = 2. ' + count + '</text></svg>';
  const bytes = await sharp(Buffer.from(svg)).jpeg().toBuffer();
  const pages = Array.from({ length: count }, () => ({ width: 600, height: 800, bytes }));
  return { name, mimeType: "application/pdf", buffer: Buffer.from(jpegPagesToPdf(pages)) };
}

async function upload(page, file) {
  await page.goto("/");
  await page.getByRole("button", { name: "导入试卷", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "导入试卷" });
  await dialog.getByLabel("选择 PDF 或 Word 文件").setInputFiles(file);
  const saved = page.waitForResponse(r => new URL(r.url()).pathname === "/api/documents" && r.request().method() === "POST");
  await dialog.getByRole("button", { name: "开始导入" }).click();
  const response = await saved;
  expect(response.ok(), await response.text()).toBeTruthy();
  return { id: (await response.json()).id, dialog };
}

async function verifyProgress(request, id, status, count) {
  await expect.poll(async () => {
    const progress = await (await request.get(`/api/documents/${id}/progress`)).json();
    return [progress.document?.status, progress.pages?.length, progress.document?.status === "failed" ? progress.document.error : null];
  }, { timeout: 18000 }).toEqual([status, count, null]);
}

test("旧浏览器和禁用存储时，主线程及 PDF Worker 均能分页，原卷只发送一次", async ({ page, request }) => {
  let posts = 0, fallbacks = 0, workers = 0;
  page.on("request", req => {
    if (req.method() !== "POST") return;
    const path = new URL(req.url()).pathname;
    if (path === "/api/documents") posts++;
    if (path.endsWith("/prepare")) fallbacks++;
  });
  await page.addInitScript(() => {
    delete Uint8Array.prototype.toHex;
    delete Uint8Array.prototype.toBase64;
    delete Crypto.prototype.randomUUID;
    delete AbortSignal.any;
    delete AbortSignal.timeout;
    Object.defineProperty(window, "indexedDB", { get() { throw new Error("Storage disabled"); } });
  });
  await page.route(/pdf\.worker[^/]+\.mjs/, async route => {
    workers++;
    const original = await route.fetch();
    await route.fulfill({ response: original, body: "delete Uint8Array.prototype.toHex; delete Uint8Array.prototype.toBase64; delete Promise.try;\n" + await original.text() });
  });
  const { id, dialog } = await upload(page, await fixture("受限浏览器.pdf", 2));
  await expect(dialog.getByText(/无法暂存文件/)).toBeVisible();
  await expect(dialog.getByText(/原卷已保存到/)).toBeVisible();
  await verifyProgress(request, id, "awaiting_model", 2);
  expect([posts, fallbacks, workers]).toEqual([1, 0, 1]);
  await page.reload();
  await expect(page.getByText(/恢复未完成导入/)).toHaveCount(0);
});

test("文件损坏时说明原因，不反复分页或计入处理中", async ({ page, request }) => {
  let preparations = 0;
  page.on("request", req => { if (req.url().endsWith("/prepare")) preparations++; });
  const { id, dialog } = await upload(page, {
    name: "损坏试卷.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7\ntruncated\n%%EOF"),
  });
  await expect(dialog.locator(".wb-upload-tasks")).toContainText("无法读取 PDF");
  await expect.poll(async () => (await (await request.get(`/api/documents/${id}/progress`)).json()).document.status).toBe("failed");
  const result = await (await request.get("/api/documents?group=preprocessing")).json();
  expect(result.stats.processing).toBe(0);
  expect(result.documents.some(doc => doc.id === id)).toBeTruthy();
  expect(preparations).toBe(0);
});

test("没有 Web Worker 时，纯 Node 后台从原卷生成分页，关闭网页后继续", async ({ page, request }) => {
  await page.addInitScript(() => { window.Worker = undefined; });
  const { id, dialog } = await upload(page, await fixture("后台补页.pdf", 3));
  await expect(dialog.getByText(/原卷已保存到/)).toBeVisible();
  await page.close();
  await verifyProgress(request, id, "awaiting_model", 3);
  const { pages, preparation } = await (await request.get(`/api/documents/${id}/progress`)).json();
  expect(preparation.status).toBe("complete");
  const jpg = await (await request.get(pages[0].imageUrl)).body();
  expect((await sharp(jpg).stats()).channels[0].min).toBeLessThan(100);
});

test("旧版 toHex 错误且页数为零的原卷可直接恢复", async ({ page, request }) => {
  const file = await fixture("历史失败记录.pdf", 4);
  const { id } = await (await request.post("/api/documents", { multipart: { file, pageCount: "0" } })).json();
  expect((await request.patch(`/api/documents/${id}`, { data: { status: "failed", error: "n.toHex is not a function" } })).ok()).toBeTruthy();
  await page.goto("/review/" + id);
  await page.getByRole("button", { name: "重新生成分页图" }).click();
  await verifyProgress(request, id, "awaiting_model", 4);
  await expect(page.getByText("等待配置模型", { exact: true })).toBeVisible();
});

test("上传中断后只补缺失页，保留已存图片和页面编号", async ({ page, request }) => {
  let pageUploads = 0;
  await page.route("**/api/documents/*/pages", route => ++pageUploads === 2
    ? route.fulfill({ status: 400, json: { error: "第二页保存中断" } }) : route.continue());
  const { id, dialog } = await upload(page, await fixture("部分上传.pdf", 6));
  await expect(dialog.locator(".wb-upload-tasks")).toContainText("第二页保存中断");
  const progress = async () => (await request.get(`/api/documents/${id}/progress`)).json();
  await expect.poll(async () => (await progress()).document.status).toBe("failed");
  const { pages } = await progress();
  expect(pages).toHaveLength(1);
  await page.goto("/review/" + id);
  await page.getByRole("button", { name: "重新生成分页图" }).click();
  await verifyProgress(request, id, "awaiting_model", 6);
  expect((await progress()).pages[0]).toMatchObject({ pageId: pages[0].pageId, imageUrl: pages[0].imageUrl });
});

test("在确认页数之前删除，不能重新创建或恢复原卷", async ({ page, request }) => {
  let posts = 0;
  page.on("request", req => { if (req.method() === "POST" && new URL(req.url()).pathname === "/api/documents") posts++; });
  await page.route(/\/api\/documents\/[^/]+$/, async route => {
    if (route.request().method() === "PATCH" && route.request().postDataJSON().browserPageCount) {
      const deleted = await request.delete(route.request().url(), { data: { mode: "with_questions" } });
      expect(deleted.ok()).toBeTruthy();
    }
    await route.continue();
  });
  const { id, dialog } = await upload(page, await fixture("删除验证.pdf", 5));
  await expect(dialog.locator(".wb-upload-tasks")).toContainText("原卷已删除");
  await page.reload();
  expect(posts).toBe(1);
  await expect(page.getByText(/恢复未完成导入/)).toHaveCount(0);
  expect((await request.get(`/api/documents/${id}/progress`)).status()).toBe(404);
  expect((await request.get("/api/documents?search=删除验证").then(r => r.json())).documents).toHaveLength(0);
});

test("真实导入 → 本机模拟视觉模型 → 审核入库 → 组卷 → Word、PDF", async ({ page, request }) => {
  test.setTimeout(60000);
  let sawImage = false;
  const model = createServer(async (req, res) => {
    let body = "";
    for await (const data of req) body += data;
    sawImage ||= body.includes("data:image/");
    const question = { number: "1", stem: "解方程 x + 1 = 2，求 x 的值。", type: "fill", options: [], answer: "1",
      analysis: "两边同时减去一。", answerSource: "answer", uncertainties: [], firstLinePage: 1, assets: [], tags: ["方程"],
      uniqueImageCount: 0, selectedImageCount: 0, missingImages: [], unlocatedImages: false, needsHumanReview: false };
    res.writeHead(200, { "content-type": "text/event-stream" });
    for (const record of [{ event: "meta", questionCount: 1 }, { event: "question", question }, { event: "done" }]) {
      res.write("data: " + JSON.stringify({ choices: [{ delta: { content: JSON.stringify(record) + "\n" } }] }) + "\n\n");
    }
    res.end("data: [DONE]\n\n");
  });
  model.listen(0, "127.0.0.1");
  await once(model, "listening");
  try {
    const profile = await request.post("/api/model-profiles", { data: {
      service: "custom", displayName: "本机模拟模型", provider: "openai-chat-completions", model: "fixture",
      baseUrl: "http://127.0.0.1:" + model.address().port + "/v1", apiKey: "test-only",
    } });
    expect(profile.ok(), await profile.text()).toBeTruthy();
    const { id } = await upload(page, await fixture("测试题.pdf"));
    await verifyProgress(request, id, "reviewing", 1);
    expect(sawImage).toBeTruthy();
    await page.goto("/review/" + id);
    await page.getByRole("button", { name: "确认入库", exact: true }).click();
    await expect(page.getByRole("button", { name: "第 1 题 · 填空题 · 已入库" })).toBeVisible();
    const results = await (await request.get("/api/questions?q=解方程")).json();
    expect(results.questions).toHaveLength(1);
    await page.goto("/papers/new?ids=" + results.questions[0].id);
    await page.getByRole("button", { name: "保存试卷" }).click();
    await expect(page).toHaveURL(/\/papers\/(?!new)[^/]+$/);
    const paper = page.url().split("/").at(-1);
    for (const [format, magic] of [["docx", "PK"], ["pdf", "%PDF-"]]) {
      const response = await request.get(`/api/papers/${paper}/${format}`);
      expect(response.ok()).toBeTruthy();
      expect((await response.body()).subarray(0, magic.length).toString()).toBe(magic);
    }
  } finally { model.close(); model.closeAllConnections(); }
});

test("阅读材料题从原卷导入后可按材料搜索，单题组卷保留完整材料", async ({ page, request }) => {
  test.setTimeout(90000);
  const passage = "At Pine Quay the blue shuttle leaves at noon.";
  const lines = [passage,"1. What colour is the shuttle? A. Blue B. Red","2. When does it leave?","Answers: 1. A  2. At noon."];
  const image = await sharp(Buffer.from('<svg width="650" height="600" xmlns="http://www.w3.org/2000/svg"><rect width="650" height="600" fill="white"/>' +
    lines.map((line,i)=>`<text x="20" y="${60+i*50}" font-size="20">${line}</text>`).join("") + "</svg>")).jpeg().toBuffer();
  const questions = [
    { number:"1", type:"single", stem:"What colour is the shuttle?", options:[{key:"A",content:"Blue"},{key:"B",content:"Red"}], answer:"A" },
    { number:"2", type:"answer", stem:"When does it leave?", options:[], answer:"At noon." }
  ].map(q => ({ ...q, sharedMaterial:{firstNumber:"1",text:passage}, analysis:"", firstLinePage:1, assets:[], tags:[],
    expectedImageCount:0,missingImages:[],unlocatedImages:false,needsHumanReview:false }));
  let protocolReceived=false;
  const model=createServer(async(req,res)=>{
    let body="";for await(const part of req) body+=part;
    protocolReceived ||= body.includes("sharedMaterial") && body.includes("data:image/");
    res.writeHead(200,{"content-type":"text/event-stream"});
    for(const record of [{event:"meta",questionCount:2},...questions.map(question=>({event:"question",question})),{event:"done"}])
      res.write("data: "+JSON.stringify({choices:[{delta:{content:JSON.stringify(record)+"\n"}}]})+"\n\n");
    res.end("data: [DONE]\n\n");
  });
  model.listen(0,"127.0.0.1");await once(model,"listening");
  try {
    const profile=await request.post("/api/model-profiles",{data:{service:"custom",displayName:"本机材料题模拟",provider:"openai-chat-completions",model:"group-fixture",baseUrl:`http://127.0.0.1:${model.address().port}/v1`,apiKey:"fixture-only"}});
    expect(profile.ok(),await profile.text()).toBeTruthy();
    const {id}=await upload(page,{name:"原创英语阅读.pdf",mimeType:"application/pdf",buffer:Buffer.from(jpegPagesToPdf([{width:650,height:600,bytes:image}]))});
    await verifyProgress(request,id,"reviewing",1);
    expect(protocolReceived).toBeTruthy();
    await page.goto("/review/"+id);
    await expect(page.getByText(passage,{exact:false}).first()).toBeVisible();
    await page.getByRole("button",{name:"确认入库",exact:true}).click();
    await page.getByRole("button",{name:/第 2 题 ·/}).click();
    await page.getByRole("button",{name:"确认入库",exact:true}).click();
    await page.reload();
    const results=await(await request.get("/api/questions?q=Pine")).json();
    const items=results.questions.filter(q=>q.source.documentId===id);
    expect(items).toHaveLength(2);
    const second=items.find(q=>q.number==="2");
    expect(second.stem).toContain(passage);expect(second.stem).toContain("When does it leave?");expect(second.answer).toBe("At noon.");
    await page.goto("/papers/new?ids="+second.id);await page.getByRole("button",{name:"保存试卷"}).click();
    await expect(page).toHaveURL(/\/papers\/(?!new)[^/]+$/);
    const paper=page.url().split("/").at(-1);
    const docx=await request.get(`/api/papers/${paper}/docx`);
    expect(docx.ok()).toBeTruthy();
    const xml=zipEntry(await docx.body(),"word/document.xml").toString("utf8");
    expect(xml.split(passage)).toHaveLength(2);expect(xml).toContain("When does it leave?");expect(xml).not.toContain("What colour");
  } finally {model.close();model.closeAllConnections();}
});

test("完形填空无独立题干时保留原卷空格、独立选项、审核和单题导出", async ({ page, request }) => {
  test.setTimeout(90000);
  const passage = "At Cedar Quay (1) __ boats moved (2) __.";
  const lines = [passage,"1. A. green B. purple","2. A. quietly B. noisily","Answers: 1. A  2. A"];
  const image = await sharp(Buffer.from('<svg width="650" height="600" xmlns="http://www.w3.org/2000/svg"><rect width="650" height="600" fill="white"/>' +
    lines.map((line,i)=>`<text x="20" y="${60+i*50}" font-size="20">${line}</text>`).join("") + "</svg>")).jpeg().toBuffer();
  const questions = [
    { number:"1", type:"single", stem:"", options:[{key:"A",content:"green"},{key:"B",content:"purple"}], answer:"A" },
    { number:"2", type:"single", stem:"", options:[{key:"A",content:"quietly"},{key:"B",content:"noisily"}], answer:"A" }
  ].map(q => ({ ...q, sharedMaterial:{firstNumber:"1",text:passage,blankMarker:`(${q.number}) __`}, analysis:"", firstLinePage:1, assets:[], tags:[],
    expectedImageCount:0,missingImages:[],unlocatedImages:false,needsHumanReview:false }));
  let protocolReceived=false;
  let reextractOptions=questions[1].options;
  let reextractStem="";
  const model=createServer(async(req,res)=>{
    let body="";for await(const part of req) body+=part;
    if (!JSON.parse(body).stream) {
      res.writeHead(200,{"content-type":"application/json"});
      res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({...questions[1],stem:reextractStem,options:reextractOptions})}}]}));
      return;
    }
    protocolReceived ||= body.includes("sharedMaterial") && body.includes("data:image/");
    res.writeHead(200,{"content-type":"text/event-stream"});
    for(const record of [{event:"meta",questionCount:2},...questions.map(question=>({event:"question",question})),{event:"done"}])
      res.write("data: "+JSON.stringify({choices:[{delta:{content:JSON.stringify(record)+"\n"}}]})+"\n\n");
    res.end("data: [DONE]\n\n");
  });
  model.listen(0,"127.0.0.1");await once(model,"listening");
  try {
    const profile=await request.post("/api/model-profiles",{data:{service:"custom",displayName:"本机完形模拟",provider:"openai-chat-completions",model:"cloze-fixture",baseUrl:`http://127.0.0.1:${model.address().port}/v1`,apiKey:"fixture-only"}});
    expect(profile.ok(),await profile.text()).toBeTruthy();
    const {id}=await upload(page,{name:"原创完形.pdf",mimeType:"application/pdf",buffer:Buffer.from(jpegPagesToPdf([{width:650,height:600,bytes:image}]))});
    await verifyProgress(request,id,"reviewing",1);
    expect(protocolReceived).toBeTruthy();
    await page.goto("/review/"+id);
    await expect(page.getByText("At Cedar Quay",{exact:false}).first()).toBeVisible();
    await page.getByRole("button",{name:"确认入库",exact:true}).click();
    await page.getByRole("button",{name:/第 2 题 ·/}).click();
    await page.getByRole("button",{name:"确认入库",exact:true}).click();
    await page.reload();
    const results=await(await request.get("/api/questions?q=Cedar")).json();
    const items=results.questions.filter(q=>q.source.documentId===id);
    expect(items).toHaveLength(2);
    const second=items.find(q=>q.number==="2");
    expect(second.stem).toContain(passage);expect(second.stem).toContain("原卷空格：(2) __");expect(second.answer).toBe("A");expect(second.options.map(o=>o.content)).toEqual(["quietly","noisily"]);
    const recognize = () => request.post(`/api/questions/${second.id}/reextract`,{data:{regions:[{page:1,bbox:{x:5,y:5,width:90,height:90}}]}});
    const valid=await recognize();
    expect(valid.ok(),await valid.text()).toBeTruthy();
    const recognition=(await valid.json()).recognition;
    expect(recognition.stem).toBe(second.stem);
    expect(recognition.options).toEqual(second.options);
    for (const stray of ["How did the boats move?", "Select the answer for (1) __."]) {
      reextractStem=stray;
      const rejected=await recognize();
      expect(rejected.status()).toBe(422);
      const body=await rejected.json();
      expect(body.error).toContain("原卷空格");
      expect(body.recognition).toBeUndefined(); // no replacement to preview or apply
    }
    reextractOptions=[];
    for (const stem of ["", "How did the boats move?"]) {
      reextractStem=stem;
      expect((await recognize()).status()).toBe(422);
    }
    const persisted=(await(await request.get("/api/questions?q=Cedar")).json()).questions.find(q=>q.id===second.id);
    expect(persisted.stem).toBe(second.stem);
    expect(persisted.options).toEqual(second.options);
    await page.goto("/papers/new?ids="+second.id);await page.getByRole("button",{name:"保存试卷"}).click();
    await expect(page).toHaveURL(/\/papers\/(?!new)[^/]+$/);
    const paper=page.url().split("/").at(-1);
    const docx=await request.get(`/api/papers/${paper}/docx`);
    expect(docx.ok()).toBeTruthy();
    const xml=zipEntry(await docx.body(),"word/document.xml").toString("utf8");
    expect(xml).toContain("At Cedar Quay");expect(xml).toContain("原卷空格：");expect(xml).toContain("quietly");expect(xml).not.toContain("purple");
  } finally {model.close();model.closeAllConnections();}
});
