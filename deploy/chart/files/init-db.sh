#!/bin/bash
# 資料庫第一次啟動時執行。tabloom 的設定與使用者的資料各用一個一般帳號，互相讀不到。
psql -v ON_ERROR_STOP=1 -v settings="$SETTINGS_PASSWORD" -v data="$DATA_PASSWORD" <<'SQL'
create role tabloom login password :'settings';
create role tabloom_admin login createrole password :'data';
create database tabloom owner tabloom;
create database data owner tabloom_admin;
revoke connect on database tabloom, postgres, template1 from public;
-- 超級使用者只能在容器裡使用，不能從網路登入。
alter role postgres password null;
SQL
