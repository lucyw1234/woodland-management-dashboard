alter table woodland.orders
  drop constraint orders_payment_arrangement_check,
  add constraint orders_payment_arrangement_check
    check (payment_arrangement in ('deposit','full','installments'));