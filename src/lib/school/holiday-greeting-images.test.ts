import test from "node:test";
import assert from "node:assert/strict";
import { holidayGreetingImage } from "./holiday-greeting-images.ts";

test("christmas/boxing greeting photo is a compact JPEG that opens on phones", () => {
  for (const key of ["christmas-eve", "christmas", "boxing-day"]) {
    const image = holidayGreetingImage(key)!;
    assert.ok(image, key);
    assert.equal(image.contentType, "image/jpeg");
    assert.match(image.filename, /\.jpg$/);
    assert.deepEqual([...image.content.subarray(0, 3)], [0xff, 0xd8, 0xff]);
    assert.ok(image.content.length > 50_000 && image.content.length < 300_000, `${key} ${image.content.length}`);
  }
  assert.notEqual(holidayGreetingImage("christmas")!.filename, holidayGreetingImage("boxing-day")!.filename);
});

test("other holidays use public photo banners (not bundled base64)", () => {
  // Bundled bytes are only for the approved Christmas/Boxing Day photos;
  // every other occasion banner is fetched from public/holiday-banners/
  // by the server sender (see holidayBannerPath), keeping the bundle sane.
  assert.equal(holidayGreetingImage("new-year"), null);
  assert.equal(holidayGreetingImage("jamhuri"), null);
  assert.equal(holidayGreetingImage(""), null);
});
