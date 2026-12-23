import type { Query, Reply, Staff } from "./showroom.ts";

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function id(v:unknown): v is string { return typeof v==="string" && uuid.test(v); }
function date(v:unknown): v is string {
  if(typeof v!=="string" || !/^\d{4}-\d{2}-\d{2}$/.test(v))return false;
  const d=new Date(v+"T00:00:00Z");
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0,10)===v;
}
function amount(v:unknown): string|null {
  if(typeof v!=="string"&&typeof v!=="number")return null;
  const s=String(v);
  return /^\d{1,12}(\.\d{1,2})?$/.test(s)?s:null;
}
function text(v:unknown,max:number): v is string { return typeof v==="string"&&v.trim().length>0&&v.trim().length<=max; }

export async function finance(req:Request,u:URL,me:Staff,query:Query,reply:Reply,enabled:boolean):Promise<Response> {
  // Only the owner and managers can reach finance; the database then decides (managers need owner approval).
  if(!["owner","manager"].includes(me.role))return reply({error:"Finance access requires the owner or an approved manager"},403);
  if(!enabled)return reply({error:"Finance foundation is not enabled"},503);
  const action=u.searchParams.get("action");
  try {
    const [gate]=await query("select woodland_finance.has_access($1::uuid) ok",[me.id]);
    if(gate?.ok!==true)return reply({error:"Finance access requires the owner or an approved manager"},403);
    if(action==="finance_access_policy"||action==="finance_set_manager_access"){
      if(me.role!=="owner")return reply({error:"Only the owner can manage finance access"},403);
      if(req.method==="POST"&&action==="finance_set_manager_access"){
        const b=await req.json().catch(()=>({}));
        if(typeof b.enabled!=="boolean"||!text(b.note,500))return reply({error:"Choose on or off and give an approval note"},400);
        await query("select woodland_finance.set_manager_access($1::uuid,$2::boolean,$3)",[me.id,b.enabled,b.note]);
      }
      const [policy]=await query(`select p.managers_enabled,p.changed_at,p.approval_note,a.display_name as changed_by
        from woodland_finance.access_policy p left join woodland.staff_accounts a on a.id=p.changed_by where p.singleton`,[]);
      return reply({policy});
    }
    if(req.method==="GET"){
      if(action==="finance_monthly"){
        const month=u.searchParams.get("month");
        if(!date(month)||!month.endsWith("-01"))return reply({error:"Select a month (YYYY-MM-01)"},400);
        const [r]=await query("select woodland_finance.monthly_report($1::uuid,$2::date) report",[me.id,month]);
        return reply({report:r.report});
      }
      if(action==="finance_report_series"){
        const month=u.searchParams.get("month");
        if(!date(month)||!month.endsWith("-01"))return reply({error:"Select a month"},400);
        const rows=await query("select woodland_finance.monthly_report($1::uuid,m::date) report from generate_series($2::date-interval '5 months',$2::date,interval '1 month') m order by m",[me.id,month]);
        // Source workbook figures are deliberately separate from verified live sales.
        const archive=await query(`with latest as (
          select source_digest from woodland_finance.historical_import_batches order by imported_at desc,source_digest desc limit 1
        )
        select source_month::text as month,
          count(*) filter(where source_sheet='sales')::int sales_rows,
          count(*) filter(where source_sheet='sales' and cardinality(flags)>0)::int flagged_sales_rows,
          count(*) filter(where source_sheet='sales' and 'paid_status_conflict'=any(flags))::int payment_conflicts,
          sum((payload->>'price')::numeric) filter(where source_sheet='sales') source_sales_kes,
          sum((payload->>'cost')::numeric) filter(where source_sheet='sales') source_cost_kes,
          sum((payload->>'cash')::numeric) filter(where source_sheet='sales') source_cash_kes,
          sum((payload->>'balance')::numeric) filter(where source_sheet='sales') source_balance_kes,
          count(*) filter(where source_sheet='expenses')::int expense_rows,
          count(*) filter(where source_sheet='expenses' and cardinality(flags)>0)::int flagged_expense_rows,
          sum((payload->>'amount')::numeric) filter(where source_sheet='expenses') source_expense_kes
        from woodland_finance.historical_source_rows join latest using(source_digest)
        where source_sheet in ('sales','expenses') group by source_month order by source_month nulls last`,[]);
        return reply({months:rows.map(r=>r.report),archive_months:archive});
      }
      // Read options, history and expense ledger only through an owner-gated route.
      const page=Number(u.searchParams.get("page")??"0");
      if(!Number.isSafeInteger(page)||page<0||page>10000)return reply({error:"Invalid page"},400);
      await query("select woodland_finance.assert_owner($1::uuid)",[me.id]);
      if(action==="finance_cost_orders"){
        const month=u.searchParams.get("month");
        if(!date(month)||!month.endsWith("-01"))return reply({error:"Select a month"},400);
        const rows=await query(`select o.id, o.external_order_id, coalesce(o.showroom_product,p.name) as showroom_product, cst.full_name as customer_name, o.confirmed_at, o.quoted_total_kes, o.ready_made_id,
          case when o.ready_made_id is not null and (select count(*) from woodland.orders x where x.ready_made_id=o.ready_made_id and x.confirmed_at is not null and x.cancelled_at is null and lower(x.status) not in ('draft','cancelled') and not exists(select 1 from woodland.live_receipt_test_orders t where t.order_id=x.id))>1 then true else false end as ambiguous_stock_link,
          c.amount_kes as production_cost_kes,c.recorded_at as cost_recorded_at
          from woodland.orders o left join woodland.customers cst on cst.id=o.customer_id left join woodland.products p on p.id=o.product_id left join lateral(select amount_kes,recorded_at from woodland_finance.cost_revisions r
          where (o.ready_made_id is null and r.order_id=o.id) or (o.ready_made_id is not null and r.ready_made_id=o.ready_made_id)
          order by revision_id desc limit 1)c on true where o.confirmed_at is not null and o.cancelled_at is null and lower(o.status) not in ('draft','cancelled')
          and not exists(select 1 from woodland.live_receipt_test_orders t where t.order_id=o.id)
          and o.confirmed_at>=($1::date::timestamp at time zone 'Africa/Nairobi') and o.confirmed_at<(($1::date+interval '1 month') at time zone 'Africa/Nairobi')
          order by o.confirmed_at desc,o.id limit 51 offset $2`,[month,page*50]);
        return reply({orders:rows.slice(0,50),more:rows.length>50});
      }
      if(action==="finance_payments"){
        const month=u.searchParams.get("month");
        if(!date(month)||!month.endsWith("-01"))return reply({error:"Select a month"},400);
        const rows=await query(`select p.id,o.external_order_id,c.full_name as customer_name,p.amount_kes,p.payment_method,coalesce(p.paid_at,p.payment_date) as paid_at,
          case when o.confirmed_at is null or o.cancelled_at is not null or lower(o.status) in ('draft','cancelled') then 'excluded'
          when p.id=o.initial_payment_id then 'initial' when o.initial_payment_id is not null then 'subsequent' else 'unclassified' end as classification
          from woodland.order_payments p join woodland.orders o on o.id=p.order_id left join woodland.customers c on c.id=o.customer_id
          where p.verification_status='verified' and not exists(select 1 from woodland.live_receipt_test_orders t where t.order_id=o.id)
          and coalesce(p.paid_at,p.payment_date)>=($1::date::timestamp at time zone 'Africa/Nairobi') and coalesce(p.paid_at,p.payment_date)<(($1::date+interval '1 month') at time zone 'Africa/Nairobi')
          order by coalesce(p.paid_at,p.payment_date) desc,p.id limit 51 offset $2`,[month,page*50]);
        return reply({payments:rows.slice(0,50),more:rows.length>50});
      }
      if(action==="finance_cost_stock"){
        const rows=await query(`select s.id,s.item_code,s.name,s.status,s.selling_price_kes,c.amount_kes as production_cost_kes,c.recorded_at as cost_recorded_at
          from woodland.ready_mades s left join lateral(select amount_kes,recorded_at from woodland_finance.cost_revisions where ready_made_id=s.id order by revision_id desc limit 1)c on true
          where s.source is distinct from 'dashboard_pilot_test' order by s.created_at desc,s.id limit 51 offset $1`,[page*50]);
        return reply({stock:rows.slice(0,50),more:rows.length>50});
      }
      if(action==="finance_expenses"){
        const month=u.searchParams.get("month");
        if(!date(month)||!month.endsWith("-01"))return reply({error:"Select a month"},400);
        const rows=await query(`select e.id,e.expense_date,e.category,e.description,e.amount_kes,e.payment_method,e.reference,e.recorded_at,
          ra.display_name as recorded_by,v.voided_at,v.reason as void_reason,va.display_name as voided_by
          from woodland_finance.expenses e left join woodland_finance.expense_voids v on v.expense_id=e.id
          left join woodland.staff_accounts ra on ra.id=e.actor_id left join woodland.staff_accounts va on va.id=v.actor_id
          where e.expense_date >= $1::date and e.expense_date < ($1::date+interval '1 month')
          order by e.expense_date desc,e.id limit 51 offset $2`,[month,page*50]);
        return reply({expenses:rows.slice(0,50),more:rows.length>50});
      }
      if(action==="finance_cost_history"){
        const target=u.searchParams.get("target"),kind=u.searchParams.get("kind");
        if(!id(target)||!["order","stock"].includes(kind??""))return reply({error:"Select a cost target"},400);
        const rows=await query(`select r.revision_id,r.amount_kes,r.note,r.recorded_at,a.display_name as recorded_by from woodland_finance.cost_revisions r
          left join woodland.staff_accounts a on a.id=r.actor_id where r.${kind==="order"?"order_id":"ready_made_id"}=$1::uuid order by revision_id desc limit 51 offset $2`,[target,page*50]);
        return reply({history:rows.slice(0,50),more:rows.length>50});
      }
      return reply({error:"Unknown finance action"},404);
    }
    if(req.method!=="POST")return reply({error:"Method not allowed"},405);
    let b;
    try{b=await req.json();}catch{return reply({error:"Invalid JSON"},400);}
    if(!b||typeof b!=="object"||Array.isArray(b))return reply({error:"Invalid request"},400);
    if(action==="finance_save_cost"){
      const value=amount(b.amount_kes);
      if(!id(b.request_id)||!(id(b.order_id)&&b.ready_made_id==null||id(b.ready_made_id)&&b.order_id==null)||value===null||!text(b.note,1000))return reply({error:"Invalid cost details"},400);
      const [r]=await query("select woodland_finance.save_cost($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::numeric,$6) revision_id",
        [me.id,b.request_id,b.order_id??null,b.ready_made_id??null,value,b.note]);
      return reply(r);
    }
    if(action==="finance_record_expense"){
      const value=amount(b.amount_kes);
      // Overheads only: materials and labour for an order or stock item go in its production cost, so they are never subtracted twice.
      if(!["Rent","Salaries and wages","Electricity","Water","Internet and airtime","Taxes and licences","Marketing","Repairs and maintenance","Equipment purchases","Showroom improvements","Transport","Other"].includes(b.category))return reply({error:"Choose an overhead expense category. Materials and labour for a specific order or stock item belong in its production cost, not in expenses."},400);
      if(!id(b.request_id)||!date(b.expense_date)||!text(b.category,100)||!text(b.description,1000)||value===null||Number(value)<=0||
        !["cash","mpesa","bank","other"].includes(b.payment_method)||(b.reference!=null&&(typeof b.reference!=="string"||b.reference.length>200)))return reply({error:"Invalid expense details"},400);
      const [r]=await query("select woodland_finance.record_expense($1::uuid,$2::uuid,$3::date,$4,$5,$6::numeric,$7,$8) id",
        [me.id,b.request_id,b.expense_date,b.category,b.description,value,b.payment_method,b.reference??null]);
      return reply(r);
    }
    if(action==="finance_void_expense"){
      if(!id(b.expense_id)||!text(b.reason,1000))return reply({error:"Select an expense and correction reason"},400);
      const [r]=await query("select woodland_finance.void_expense($1::uuid,$2::uuid,$3) id",[me.id,b.expense_id,b.reason]);
      return reply(r);
    }
    return reply({error:"Unknown finance action"},404);
  }catch(e){
    const code=(e as {code?:string})?.code;
    if(code==="42501")return reply({error:"Finance access requires the owner or an approved manager"},403);
    if(code==="22023"||code==="22003"||code==="23514")return reply({error:"Invalid finance details; check the selected record and values"},400);
    if(code==="23505")return reply({error:"This request conflicts with a previously saved record"},409);
    // Do not leak SQL, staff IDs, customer data or connection details.
    return reply({error:"Finance operation unavailable; retry or contact support"},503);
  }
}

