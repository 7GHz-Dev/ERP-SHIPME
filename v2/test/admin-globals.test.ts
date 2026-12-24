import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

/**
 * สคริปต์ของหน้า admin ใช้ global ร่วมกันทั้งหน้า — ประกาศชื่อซ้ำ = ไฟล์ที่โหลดทีหลังทับของเดิมเงียบ ๆ
 * (22 ธ.ค. 69: incentive.js ประกาศ incLoad ทับของ shipping-income.js → รายงานรายได้ชิปปิ้งดึงข้อมูลไม่ได้)
 */
test('admin.html: no two scripts declare the same global function or variable', () => {
  const html = readFileSync('public/admin.html', 'utf8');
  const owner = new Map<string, string>(), clash: string[] = [];
  for (const [, src] of html.matchAll(/<script src="\/([\w-]+\.js)"/g)) {
    const file = `public/${src}`;
    if (!existsSync(file)) continue;
    const names = new Set([...readFileSync(file, 'utf8').matchAll(/^(?:async )?(?:function|var|let|const)\s+([A-Za-z_$][\w$]*)/gm)].map((m) => m[1]));
    for (const name of names) {
      if (owner.has(name)) clash.push(`${name}: ${owner.get(name)} / ${src}`);
      else owner.set(name, src);
    }
  }
  assert.ok(owner.has('incLoad') && owner.has('incvLoad'), 'the scan sees both pages');
  assert.deepEqual(clash, []);
});

test('admin.html: ids written by the incentive page do not exist on other pages', () => {
  const html = readFileSync('public/admin.html', 'utf8');
  const ids = [...readFileSync('public/incentive.js', 'utf8').matchAll(/id="([\w-]+)"/g)].map((m) => m[1]);
  assert.ok(ids.length > 3);
  assert.deepEqual(ids.filter((id) => html.includes(`id="${id}"`)), []);
});
