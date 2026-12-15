alter table welcome_page
  add column if not exists pwa_install_prompt_enabled boolean not null default true;
