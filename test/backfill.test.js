"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { parseFeed, readTable, mergeTables } = require("../lib/backfill");

const item = (date, text) => `<item><title>x</title><link>https://x/1</link><pubDate>${date}</pubDate><content:encoded><![CDATA[<p>${text}</p>]]></content:encoded></item>`;

test("reads the ways Lebanese sites write the prices", () => {
  const want = { unl95: 2_120_000, unl98: 2_138_000, diesel: 2_068_000, lpg: 1_629_000 };
  for (const text of [
    "– بنزين 95 أوكتان: 2,120,000 ليرة. (+1000) -بنزين 98 أوكتان: 2,138,000 ليرة. (+1000) -المازوت: 2,068,000 ليرة. (-41000) -الغاز: 1,629,000 ليرة (+33000)",
    "بنزين 95 اوكتان: 2120.000 ل.ل. (+1000) بنزين 98: 2138.000 ل.ل. (+1000) المازوت: 2068.000 ل.ل. (-41000) الغاز: 1629.000 ل.ل.",
    "البنزين 95 أوكتان: مليونان و120 ألف ليرة البنزين 98 أوكتان: مليونان و138 ألف ليرة المازوت: مليونان و68 ألف ليرة الغاز: مليون و629 ألف ليرة",
  ]) assert.deepEqual(readTable(text), want, text);
  assert.equal(readTable("ارتفع سعر البنزين 95 أوكتان ألف ليرة"), null);
});

test("feed items are dated by Beirut day; non-price articles are skipped", () => {
  const xml = item("Fri, 11 Dec 2026 07:24:19 +0000", "بنزين 95 أوكتان: 2,119,000 ليرة. بنزين 98 أوكتان: 2,137,000 ليرة.")
    + item("Fri, 11 Dec 2026 08:00:00 +0000", "قطع الطرقات يهدّد موسم الأعياد");
  assert.deepEqual(parseFeed(xml).map((t) => [t.date, t.prices.unl95]), [["2026-12-11", 2_119_000]]);
});

test("a typing mistake on one site loses to the others", () => {
  const t = (source, unl95, more = {}) => ({ date: "2026-12-15", source, prices: { unl95, unl98: unl95 + 18_000, ...more } });
  const [m] = mergeTables([[t("a", 2_118_000)], [t("b", 2_120_000)], [t("c", 2_120_000, { lpg: 1_629_000 })]]);
  assert.equal(m.prices.unl95, 2_120_000);
  assert.equal(m.prices.lpg, 1_629_000);
});