-- Return only public labels, never queue internals. Missing jobs (for example
-- after removal) stop the browser polling without exposing their old labels.
create function public.read_video_classifications(p_work_ids text[])
returns table (work_id text, categories text[], ai_tags text[], ai_pending boolean)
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
    select i.key, coalesce(a.categories, '{}'::text[]), coalesce(a.ai_tags, '{}'::text[]),
           coalesce(a.status in ('queued', 'running'), false)
    from unnest(p_work_ids) i(key)
    left join video_tags_private.ai_classifications a on a.work_id = i.key;
end;
$$;
revoke all on function public.read_video_classifications(text[]) from public, anon, authenticated, service_role;
grant execute on function public.read_video_classifications(text[]) to anon, authenticated;
