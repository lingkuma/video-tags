-- Hosted Supabase only. Replace PROJECT_REF with the project's public ref.
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
select cron.schedule(
  'video-tags-ai-classifications', '* * * * *',
  $$select video_tags_private.dispatch_ai_classifications('https://PROJECT_REF.supabase.co/functions/v1/classify-video')$$
);
