-- Shared local-first operation ledger. Module handlers will record the final
-- acknowledgement/conflict response here so timeout-after-commit and duplicate
-- replay cannot execute a school mutation twice.
create table if not exists local_first_operation_ledger (
  school_id int not null references school_profile(id) on delete cascade,
  operation_id text not null,
  actor_id text not null references users(id) on delete cascade,
  entity_type text not null,
  entity_id text not null,
  operation_kind text not null,
  payload_hash char(64) not null,
  status text not null check (status in ('processing', 'acknowledged', 'conflict', 'rejected')) default 'processing',
  response jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (school_id, operation_id)
);
create index if not exists local_first_operation_actor_idx
  on local_first_operation_ledger (school_id, actor_id, created_at desc);
create index if not exists local_first_operation_entity_idx
  on local_first_operation_ledger (school_id, entity_type, entity_id, created_at desc);
