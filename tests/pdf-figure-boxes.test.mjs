import test from "node:test";
import assert from "node:assert/strict";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { readPdfFigurePage } from "../lib/pdf-figure-boxes.ts";
import { readSourceQuestionInventory } from "../lib/source-question-inventory.ts";

async function boxes(operations) {
  const result = await readPdfFigurePage({
    getViewport: () => ({ width: 600, height: 800, transform: [1, 0, 0, -1, 0, 800] }),
    getOperatorList: async options => {
      assert.equal(options.annotationMode, pdfjs.AnnotationMode.DISABLE);
      return {
        fnArray: operations.map(([op]) => pdfjs.OPS[op]),
        argsArray: operations.map(([, ...args]) => args),
      };
    },
  }, pdfjs);
  return result.boxes;
}

function image(...matrix) {
  return [["save"], ["transform", ...matrix], ["paintImageXObject", "im", 2000, 1000], ["restore"]];
}

test("PDF 图框按嵌套坐标及四角定位，支持旋转、斜切、镜像与状态恢复", async () => {
  assert.deepEqual(await boxes([
    ["save"], ["transform", 2, 0, 0, 2, 100, 50],
    ...image(0, 60, -30, 0, 60, 35), ["restore"],
    ...image(-60, 10, -20, -50, 300, 450),
  ]), [
    { x: 160, y: 560, width: 60, height: 120 },
    { x: 220, y: 340, width: 80, height: 60 },
  ]);
});

test("Form 与透明组的变换只应用一次，继承裁剪边界并排除软蒙版", async () => {
  const matrix = new Float32Array([2, 0, 0, 2, 100, 50]);
  assert.deepEqual(await boxes([
    ["beginGroup", { matrix, bbox: [0, 0, 100, 100] }],
    ["paintFormXObjectBegin", matrix, null],
    ["paintFormXObjectBegin", null, [10, 20, 120, 80]],
    ...image(110, 0, 0, 100, 0, 0),
    ["paintFormXObjectEnd"], ["paintFormXObjectEnd"], ["endGroup"],
    ["beginGroup", { smask: {} }], ...image(100, 0, 0, 100, 55, 55), ["endGroup"],
    ...image(100, 0, 0, 100, -20, 720),
  ]), [
    { x: 120, y: 590, width: 180, height: 120 },
    { x: 0, y: 0, width: 80, height: 80 },
  ]);
});

test("内嵌图组和重复图按每次实际放置定位，同一图层叠绘只记一次", async () => {
  assert.deepEqual(await boxes([
    ["paintInlineImageXObjectGroup", {}, [{ transform: [50, 0, 0, 30, 200, 50] }]],
    ["paintImageXObjectRepeat", "im", 50, 30, new Float32Array([200, 50, 300, 50])],
    ["paintImageMaskXObjectGroup", [{ transform: [90, 0, 0, 80, 60, 170] }]],
    ["paintImageMaskXObjectRepeat", {}, 80, 10, 5, 60, [90, 250]],
  ]), [
    { x: 200, y: 720, width: 50, height: 30 },
    { x: 300, y: 720, width: 50, height: 30 },
    { x: 60, y: 550, width: 90, height: 80 },
    { x: 90, y: 480, width: 85, height: 70 },
  ]);
});

test("去除整页扫描、微点、页脚装饰、细线、异常及页外位置，保留正文中的小图", async () => {
  assert.deepEqual(await boxes([
    ...image(600, 0, 0, 800, 0, 0), ...image(570, 0, 0, 760, 15, 20),
    ...image(1, 0, 0, 1, 220, 450), ...image(40, 0, 0, 30, 200, 15),
    ...image(550, 0, 0, 2, 25, 400), ...image(NaN, 0, 0, 90, 300, 450),
    ...image(120, 0, 0, 60, 610, 450), ...image(40, 0, 0, 30, 200, 400),
  ]), [{ x: 200, y: 370, width: 40, height: 30 }]);
});

// Real pdf.js parsing, with an ASCII-only ToUnicode fixture for the question
// number, score and answer boundary. No fonts, exam files or network required.
function syntheticPdf() {
  const stream = (s, attrs = "") => "<< " + attrs + " /Length " + s.length + " >>\nstream\n" + s + "\nendstream";
  const hex = s => Buffer.from(s, "utf16le").swap16().toString("hex");
  const cmap = "begincmap\n1 begincodespacerange\n<00> <ff>\nendcodespacerange\n2 beginbfchar\n" +
    "<41> <" + hex("1.(5分)") + ">\n<42> <" + hex("参考答案与试题解析") + ">\nendbfchar\nendcmap";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] /MediaBox [0 0 400 600] " +
      "/Resources << /XObject << /Im 7 0 R >> /Font << /F 8 0 R >> >> >>",
    "<< /Type /Page /Parent 2 0 R /Contents 5 0 R /Rotate 90 /CropBox [10 20 390 580] >>",
    "<< /Type /Page /Parent 2 0 R /Contents 6 0 R >>",
    stream("BT /F 12 Tf 30 480 Td (A) Tj ET\nq 80 0 0 50 110 200 cm /Im Do Q"),
    stream("BT /F 12 Tf 30 480 Td (B) Tj 0 -50 Td (A) Tj ET\n" +
      "q 100 0 0 60 40 180 cm BI /W 2 /H 2 /BPC 8 /CS /G ID 1234 EI Q"),
    stream("1234", "/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8"),
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /ToUnicode 9 0 R >>",
    stream(cmap),
  ];
  let pdf = "%PDF-1.4\n", xref = "xref\n0 " + (objects.length + 1) + "\n0000000000 65535 f \n";
  objects.forEach((obj, i) => {
    xref += String(pdf.length).padStart(10, "0") + " 00000 n \n";
    pdf += (i + 1) + " 0 obj\n" + obj + "\nendobj\n";
  });
  return Buffer.from(pdf + xref + "trailer\n<< /Size " + (objects.length + 1) +
    " /Root 1 0 R >>\nstartxref\n" + pdf.length + "\n%%EOF");
}

test("同一次 PDF 文本核对可选读图，旋转裁剪页和内嵌图使用视口坐标，单页回调失败不会中止", async () => {
  const bytes = syntheticPdf();
  const baseline = await readSourceQuestionInventory(bytes, 2);
  assert.equal(baseline?.questionCount, 1);
  const pages = [];
  const result = await readSourceQuestionInventory(bytes, 2, (n, page) => {
    pages.push({ n, ...page });
    if (n === 1) throw new Error("模拟单页候选框处理失败");
  });
  assert.deepEqual(result, baseline);
  assert.deepEqual(pages, [
    { n: 1, width: 560, height: 380, boxes: [{ x: 180, y: 100, width: 50, height: 80 }] },
    { n: 2, width: 400, height: 600, boxes: [{ x: 40, y: 360, width: 100, height: 60 }] },
  ]);
});
