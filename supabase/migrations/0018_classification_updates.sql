-- Return only public labels, never queue internals. Missing jobs (for example
-- after removal) stop the browser polling without exposing their old labels.
create function public.read_video_classifications(p_work_ids text[])
returns table (work_id text, categories text[], ai_tags text[], ai_pending boolean, categories_manual boolean)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if p_work_ids is null or cardinality(p_work_ids) not between 1 and 500
    or array_ndims(p_work_ids) <> 1 or exists (
      select 1 from unnest(p_work_ids) i(key)
      where i.key is null or i.key collate "C" !~ '^(youtube-[A-Za-z0-9_-]{11}|bilibili-BV[A-Za-z0-9]{10})$'
    ) then
    raise invalid_parameter_value using message = 'Invalid classification request';
  end if;
  return query
    select i.key, coalesce(a.manual_categories, a.categories, '{}'::text[]), coalesce(a.ai_tags, '{}'::text[]),
           coalesce(a.status in ('queued', 'running'), false), a.manual_categories is not null
    from unnest(p_work_ids) i(key)
    left join video_tags_private.ai_classifications a on a.work_id = i.key;
end;
$$;
revoke all on function public.read_video_classifications(text[]) from public, anon, authenticated, service_role;
grant execute on function public.read_video_classifications(text[]) to anon, authenticated;

-- A correction wins over in-flight predictions and never consumes a model call.
-- Clearing it reveals the original prediction, if there is one.
create function public.set_work_categories(p_work_id text, p_categories text[])
returns void language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  target uuid;
begin
  if actor is null then raise insufficient_privilege using message = 'Sign in required'; end if;
  if p_work_id is null or p_work_id like 'demo-%' or p_categories is null
    or cardinality(p_categories) > 2 or array_ndims(p_categories) > 1
    or (select count(distinct name) from unnest(p_categories) c(name)) <> cardinality(p_categories)
    or (cardinality(p_categories) = 2 and '其他' = any(p_categories))
    or not (p_categories <@ array[
      'ASMR','催眠','科普','冥想','环境音','音乐','故事','教育','科技','人文','时事','财经',
      '健康','美食','旅行','生活','游戏','动漫','影视','娱乐','艺术','运动','动物','其他'
    ]) then
    raise invalid_parameter_value using message = 'Invalid categories';
  end if;
  target := video_tags_private.feedback_target(p_work_id, true);
  if not exists (
    select 1 from video_tags_private.publishers p where p.video_id = target and p.user_id = actor
  ) then
    perform video_tags_private.require_catalog_admin();
  end if;
  if cardinality(p_categories) = 0 then
    update video_tags_private.ai_classifications set manual_categories = null where video_id = target;
  else
    insert into video_tags_private.ai_classifications(video_id, work_id, manual_categories, status)
      values (target, p_work_id, p_categories, 'completed')
      on conflict (video_id) do update set manual_categories = excluded.manual_categories;
  end if;
end;
$$;
revoke all on function public.set_work_categories(text, text[]) from public, anon, authenticated, service_role;
grant execute on function public.set_work_categories(text, text[]) to authenticated;
