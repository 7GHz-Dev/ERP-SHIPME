ALTER TABLE "transport_records" ADD COLUMN "table_saved_at" text DEFAULT '' NOT NULL;--> statement-breakpoint
-- แถวที่ตอนนี้แสดงในตารางขนส่งอยู่แล้ว (BL ในแพลนที่ Confirm แล้ว / แถวที่ ERP-KOLA ส่งมา) = ถือว่าบันทึกตารางขนส่งแล้ว ตารางจึงหน้าตาเหมือนเดิม
UPDATE "transport_records" r SET "table_saved_at" = r."updated_at"
WHERE exists (
  select 1 from job_plan_items i join job_plans p on p.inspect_date = i.inspect_date
  where i.inspect_date = r."transport_date"
    and upper(regexp_replace(i.bl, '\s+', '', 'g')) = r."bl_key"
    and (p.status = 'confirmed' or i.source = 'KOLA'));
