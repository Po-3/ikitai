-- 「行きたいところ」のスポットとメモを、端末間で同期するための表
--
-- 目的: スポットとメモは端末の中に保存している。ログイン中の利用者ごとにクラウドへ預け、
--       スマホとパソコンなど、同じメールアドレスでログインした端末で同じ内容が見えるようにする。
--
-- 実行: Supabase のダッシュボード → SQL Editor に貼り付けて実行する。何度実行しても同じ結果になる。
--       表を2つと、その表だけが使う関数を1つ足す。ほかの表・行は変更しない。
--
-- 行の持ち方: スポット1件＝1行。消したスポットは行を消さず removed = true の行として残す
--            （行を消すと、別の端末に残っている古い内容が次の同期で戻ってきてしまうため）。
--            edited_at は端末で変えた時刻（ミリ秒）。あとから変えたほうが勝つ。
--            updated_at はサーバーに書かれた時刻。端末は「前回のあとに書かれた行」だけを取りにくる。

create table if not exists public.ikitai_spots (
  user_id uuid not null references auth.users on delete cascade,
  spot_id text not null,                  -- アプリが付けたスポットの id
  removed boolean not null default false, -- true＝消したスポット
  edited_at bigint not null,              -- 端末で変えた時刻（ミリ秒）
  data jsonb,                             -- スポットの中身（名前・位置・メモ・地方・都道府県など）。消した行は null
  updated_at timestamptz not null default now(),
  primary key (user_id, spot_id)
);
create index if not exists ikitai_spots_changed on public.ikitai_spots (user_id, updated_at, spot_id);

-- マイマップへ戻すKMLに必要な控え（地図の名前、ピンの見た目の定義）
create table if not exists public.ikitai_meta (
  user_id uuid not null references auth.users on delete cascade,
  key text not null,
  value text,
  edited_at bigint not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, key)
);

-- 書き込みのたびに updated_at をサーバーの時刻にする。
-- すでにある行より古い内容（edited_at が小さい）での上書きは、受け付けずに元の行を残す
-- （2つの端末がほぼ同時に送ったとき、古いほうがあとから届いても、新しいほうを消さないように）。
create or replace function public.ikitai_touch() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.edited_at < old.edited_at then
    return old;
  end if;
  new.updated_at := clock_timestamp();
  return new;
end $$;

drop trigger if exists ikitai_spots_touch on public.ikitai_spots;
create trigger ikitai_spots_touch before insert or update on public.ikitai_spots
  for each row execute function public.ikitai_touch();
drop trigger if exists ikitai_meta_touch on public.ikitai_meta;
create trigger ikitai_meta_touch before insert or update on public.ikitai_meta
  for each row execute function public.ikitai_touch();

-- 自分の行だけ読み書きできる（ログインしていない人は何も読めない）
alter table public.ikitai_spots enable row level security;
drop policy if exists "own ikitai spots" on public.ikitai_spots;
create policy "own ikitai spots" on public.ikitai_spots
  for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

alter table public.ikitai_meta enable row level security;
drop policy if exists "own ikitai meta" on public.ikitai_meta;
create policy "own ikitai meta" on public.ikitai_meta
  for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

grant select, insert, update, delete on public.ikitai_spots, public.ikitai_meta to authenticated;
revoke all on public.ikitai_spots, public.ikitai_meta from anon;
