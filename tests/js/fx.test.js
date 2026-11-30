import { test } from "node:test";
import assert from "node:assert/strict";
import { toLpa, readPay, setRates, clearRates, usdToInrFor, FIXED_IN_USD } from "../../web/js/core/filters.js";

test("fixed rates when there is no live rate", () => {
  clearRates();
  assert.equal(usdToInrFor({ pay: { usd_to_inr: 90 } }), 90);
  assert.equal(toLpa(100000, "USD", "year", 90), 90);
  assert.equal(FIXED_IN_USD.EUR, 1.1);
});

test("live rates replace the fixed ones; your own rate wins when chosen", () => {
  assert.ok(setRates({ INR: 93, EUR: 0.8, JPY: 150 }, { source: "test" }));
  assert.equal(usdToInrFor({ pay: { usd_to_inr: 90 } }), 93);
  assert.equal(usdToInrFor({ pay: { usd_to_inr: 90, fx_manual: true } }), 90);
  assert.equal(toLpa(100000, "EUR", "year", 93), Math.round((100000 / 0.8) * 93 / 1e4) / 10);
  assert.ok(toLpa(10000000, "JPY", "year", 93) > 0, "currencies from the live table work too");
  assert.equal(readPay({ pay: { min: 100000, max: 100000, currency: "USD", period: "year" } }, { pay: { usd_to_inr: 90 } })[0], 93);
  assert.ok(!setRates({ EUR: 0.8 }), "rates without INR are refused");
  clearRates();
});
