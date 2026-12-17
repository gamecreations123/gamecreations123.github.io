-- TEST ONLY: stands in for Supabase Realtime's postgres_changes. Each change to public.orders is
-- sent to the local fake realtime server (tests/fake-supabase.mjs), which applies the same
-- "can this subscriber select this row?" check that Supabase does before delivering it.
create function public.test_notify_order_change() returns trigger language plpgsql as $$
begin
  perform pg_notify('rt_changes', jsonb_build_object('type', tg_op, 'schema', tg_table_schema, 'table', tg_table_name,
    'record', to_jsonb(new), 'old_record', case when tg_op = 'UPDATE' then jsonb_build_object('id', old.id) else null end)::text);
  return null;
end $$;
create trigger test_orders_changes after insert or update on public.orders for each row execute function public.test_notify_order_change();
