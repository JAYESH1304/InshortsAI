-- Local development seed data. Runs on `npm run db:start` (first time) and
-- `npm run db:reset`, never in production. Reference data such as categories
-- lives in migrations.
--
-- SAMPLE POSTS ARE FICTIONAL. Organisations, products, numbers and URLs are
-- made up (reserved .example domains) and every post is tagged "Sample".

-- -----------------------------------------------------------------------------
-- Local dev accounts (LOCAL ONLY: seed.sql never runs on the hosted project).
-- Recreated on every `npm run db:reset`, so you always have a login:
--   admin@example.com  / AdminPass123   admin, onboarded, all interests
--   reader@example.com / ReaderPass123  regular user, onboarded, 3 interests
-- Never create these on the hosted project.
-- -----------------------------------------------------------------------------

do $$
declare
  r record;
  v_id uuid;
begin
  for r in
    select * from (values
      ('admin@example.com',  'AdminPass123',  'Dev Admin',  'admin', null::text[]),
      ('reader@example.com', 'ReaderPass123', 'Dev Reader', 'user',
        array['research', 'tools-launches', 'safety-risks'])
    ) as t(email, password, name, role, interests)
  loop
    continue when exists (select 1 from auth.users where email = r.email);
    v_id := gen_random_uuid();

    -- Token columns must be '' rather than NULL, or Supabase Auth fails to log in.
    insert into auth.users (
      instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, recovery_token, email_change_token_new, email_change
    ) values (
      '00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', r.email,
      extensions.crypt(r.password, extensions.gen_salt('bf')), now(),
      '{"provider":"email","providers":["email"]}', jsonb_build_object('display_name', r.name), now(), now(),
      '', '', '', ''
    );

    insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
    values (gen_random_uuid(), v_id, v_id::text,
            jsonb_build_object('sub', v_id::text, 'email', r.email, 'email_verified', true),
            'email', now(), now(), now());

    -- The profile row comes from the handle_new_user trigger.
    update public.profiles set role = r.role, onboarding_completed_at = now() where id = v_id;

    insert into public.user_interests (user_id, category_id)
    select v_id, c.id from public.categories c
    where r.interests is null or c.slug = any (r.interests);
  end loop;
end;
$$;

do $$
declare
  r record;
  v_post_id uuid;
begin
  for r in
    select * from (values
      (1, 'Northwind AI releases Breeze-7B, a small open model tuned for long documents',
       'Northwind AI has released Breeze-7B, a seven-billion-parameter open-weight model built to read and summarise long reports on a single consumer GPU. The company says it matches larger models on its own document benchmarks, though independent results are not yet available. Weights are published under a permissive licence, with a separate commercial tier for hosted access.',
       'Breeze-7B handles inputs of up to 200,000 tokens by combining sliding-window attention with a retrieval layer that pulls relevant passages back into context. Northwind reports strong scores on its internal long-document suite but has not submitted the model to public leaderboards. Researchers we would normally cite have not yet reproduced the results, so treat the benchmark claims as preliminary.',
       array['models-benchmarks', 'research'], array['Sample', 'Open models', 'Long context'], 8, 2,
       '/samples/sample-1.svg',
       '[{"name":"Northwind AI Blog","url":"https://blog.northwind.example/breeze-7b","title":"Introducing Breeze-7B"},{"name":"Example Tech News","url":"https://news.example.com/northwind-breeze","title":"Northwind bets on small, long-context models"}]'),
      (2, 'Contoso adds an AI meeting assistant to its office suite for all business plans',
       'Contoso is rolling out an AI meeting assistant that writes summaries, lists action items and answers questions about past meetings. It will be included in all business plans from next month at no extra cost. Admins can switch it off per team, and Contoso says recordings used by the assistant are not used to train its models.',
       null,
       array['big-tech', 'tools-launches'], array['Sample', 'Productivity', 'Assistants'], 6, 4, null,
       '[{"name":"Contoso Newsroom","url":"https://contoso.example/news/meeting-assistant","title":"Meeting Assistant comes to every business plan"}]'),
      (3, 'Fabrikam Robotics raises $40 million to train warehouse robots in simulation',
       'Fabrikam Robotics has raised $40 million in a Series B round to expand its simulation platform, which trains picking robots on virtual warehouses before deployment. The startup says simulated training cut on-site setup from weeks to days for early customers. The round was led by Example Ventures, and the company plans to double its engineering team over the next year.',
       null,
       array['startups-funding'], array['Sample', 'Robotics', 'Funding'], 5, 7, null,
       '[{"name":"Example Startup Daily","url":"https://startups.example.com/fabrikam-series-b","title":"Fabrikam Robotics raises $40M"}]'),
      (4, 'Study finds AI triage tool helped nurses prioritise emergency cases faster',
       'A hospital trial at the fictional Lakeside Medical Centre found that nurses using an AI triage assistant reached priority decisions about a minute faster on average, with no rise in missed urgent cases. The authors note the study ran at one site for three months and that the tool was used alongside, not instead of, standard triage protocols.',
       'The assistant suggested an urgency level from intake notes and vital signs, and nurses could accept or override it. Overrides happened in roughly one in five cases. The researchers caution that faster decisions do not automatically mean better outcomes, and they call for multi-site trials before wider use.',
       array['science-medicine', 'practical-use-cases'], array['Sample', 'Healthcare', 'Clinical trials'], 7, 9,
       '/samples/sample-2.svg',
       '[{"name":"Journal of Example Medicine","url":"https://jem.example.org/ai-triage-trial","title":"AI-assisted triage in an emergency department"},{"name":"Example Health News","url":"https://health.example.com/ai-triage","title":"Nurses test an AI triage assistant"}]'),
      (5, 'Researchers propose a cheaper way to check whether chatbots make things up',
       'A team at the fictional Example Institute of Technology describes a method that flags likely fabricated answers by asking a model the same question several ways and comparing the results. They report it catches most hallucinations in their tests at a fraction of the cost of fact-checking every answer, but it works less well on questions with many valid answers.',
       null,
       array['research', 'safety-risks'], array['Sample', 'Hallucinations', 'Evaluation'], 7, 12, null,
       '[{"name":"Example arXiv mirror","url":"https://arxiv.example.org/abs/2612.00001","title":"Consistency checks for detecting fabricated answers"}]'),
      (6, 'Regulators in the fictional Republic of Examplia publish draft rules for AI hiring tools',
       'Examplia''s labour ministry has published draft rules requiring companies that use AI to screen job applicants to tell candidates, keep records of how the tool was tested for bias, and offer a human review on request. The draft is open for public comment for 60 days, and the rules would apply from 2028 if adopted.',
       null,
       array['safety-risks'], array['Sample', 'Regulation', 'Hiring'], 6, 15, null,
       '[{"name":"Examplia Ministry of Labour","url":"https://labour.examplia.example/ai-hiring-draft","title":"Draft rules on automated hiring tools"}]'),
      (7, 'Tailspin launches an open-source tool for testing AI agents before they go live',
       'Tailspin has open-sourced AgentCheck, a tool that runs AI agents through scripted scenarios such as refund requests or account changes and reports where they took unsafe or incorrect actions. The company says it built AgentCheck for internal use after an agent issued refunds it should not have. It supports several popular agent frameworks and runs locally.',
       null,
       array['tools-launches', 'safety-risks'], array['Sample', 'Agents', 'Testing', 'Open source'], 6, 20, null,
       '[{"name":"Tailspin Engineering Blog","url":"https://eng.tailspin.example/agentcheck","title":"Open-sourcing AgentCheck"}]'),
      (8, 'A city council uses AI to sort residents'' service requests, with mixed early results',
       'The fictional city of Port Example has started using an AI system to route residents'' service requests, from potholes to missed bin collections, to the right department. Officials say routing is faster, but staff reported that requests written in languages other than English were misrouted more often, and the council has paused it for those messages while it investigates.',
       null,
       array['practical-use-cases'], array['Sample', 'Government', 'Public services'], 4, 26, null,
       '[{"name":"Port Example Gazette","url":"https://gazette.portexample.example/ai-service-requests","title":"Council trials AI for service requests"}]'),
      (9, 'Example Labs updates its flagship model with better coding and a lower price',
       'Example Labs has updated its flagship model, saying it now solves more programming tasks on the company''s coding benchmark and costs 30 percent less per token. The update also adds a mode that explains its changes before editing files. Example Labs has not published full evaluation details, and the price cut applies only to its own API.',
       null,
       array['models-benchmarks', 'big-tech'], array['Sample', 'Coding', 'Pricing'], 8, 30, null,
       '[{"name":"Example Labs Blog","url":"https://examplelabs.example/blog/flagship-update","title":"A faster, cheaper flagship model"},{"name":"Example Tech News","url":"https://news.example.com/example-labs-price-cut","title":"Example Labs cuts prices on its top model"}]'),
      (10, 'New benchmark tests whether AI models can follow multi-step lab protocols',
       'Researchers have released LabSteps, a fictional benchmark of 1,200 laboratory procedures that checks whether AI models can plan experiments in the right order and spot unsafe steps. In the paper, current models handled short protocols well but often skipped safety checks in longer ones. The authors have withheld a small set of hazardous protocols from the public release.',
       null,
       array['research', 'science-medicine'], array['Sample', 'Benchmarks', 'Lab automation'], 6, 36, null,
       '[{"name":"Example arXiv mirror","url":"https://arxiv.example.org/abs/2612.00002","title":"LabSteps: evaluating procedural reasoning in the lab"}]'),
      (11, 'Woodgrove Bank says AI now drafts most first replies to customer emails',
       'Woodgrove Bank, a fictional retail bank, says an AI system now drafts the first reply to about 70 percent of customer emails, with staff reviewing every message before it is sent. The bank reports shorter response times and says complaint volumes have not changed. Unions have asked for clearer commitments on how the time saved will affect jobs.',
       null,
       array['practical-use-cases', 'big-tech'], array['Sample', 'Customer service', 'Banking'], 5, 44, null,
       '[{"name":"Example Business Review","url":"https://business.example.com/woodgrove-ai-email","title":"Inside Woodgrove''s AI email desk"}]'),
      (12, 'Startup Proseware raises seed funding to build AI tutors for vocational training',
       'Proseware, a fictional education startup, has raised $6 million in seed funding to build AI tutors for electricians, plumbers and other trades. The tutors walk learners through diagrams and safety rules and escalate to human instructors when unsure. The company is piloting with three training colleges and plans to publish learning-outcome data after the first year.',
       null,
       array['startups-funding', 'practical-use-cases'], array['Sample', 'Education', 'Funding'], 4, 52, null,
       '[{"name":"Example Startup Daily","url":"https://startups.example.com/proseware-seed","title":"Proseware raises $6M for trade-school AI tutors"}]'),
      (13, 'Open dataset of annotated satellite images aims to speed up flood mapping',
       'A consortium of fictional universities has released FloodMap-Open, a dataset of 50,000 satellite images labelled for flood extent, to help researchers train models that map floods within hours of a storm. Early models trained on it performed well in river regions but struggled in dense cities, which the authors say needs more urban examples.',
       null,
       array['science-medicine', 'research'], array['Sample', 'Climate', 'Datasets'], 5, 60, null,
       '[{"name":"Example Earth Science Letters","url":"https://eesl.example.org/floodmap-open","title":"FloodMap-Open: a dataset for rapid flood mapping"}]'),
      (14, 'Contoso and Northwind AI announce partnership on on-device assistants',
       'Contoso and Northwind AI say they will work together to run Northwind''s small models directly on Contoso laptops, so some assistant features work offline. The companies have not shared pricing or a release date. They say on-device processing should keep more user data on the computer, but some features will still need the cloud.',
       null,
       array['big-tech', 'models-benchmarks'], array['Sample', 'On-device AI', 'Partnerships'], 6, 70, null,
       '[{"name":"Contoso Newsroom","url":"https://contoso.example/news/northwind-partnership","title":"Contoso and Northwind AI partner on on-device AI"}]')
    ) as t(n, headline, summary, expanded, cats, tags, importance, hours_ago, image, sources)
  loop
    insert into public.posts (headline, summary, expanded_summary, image_url, tags,
                              importance_score, status, published_at)
    values (r.headline, r.summary, r.expanded, r.image, r.tags, r.importance, 'published',
            now() - make_interval(hours => r.hours_ago))
    returning id into v_post_id;

    insert into public.post_categories (post_id, category_id, is_primary)
    select v_post_id, c.id, t.ord = 1
    from unnest(r.cats) with ordinality as t(slug, ord)
    join public.categories c on c.slug = t.slug;

    insert into public.post_sources (post_id, source_name, title, url, position)
    select v_post_id, s.value ->> 'name', s.value ->> 'title', s.value ->> 'url', (s.ordinality - 1)::smallint
    from jsonb_array_elements(r.sources::jsonb) with ordinality as s(value, ordinality);
  end loop;
end;
$$;

-- -----------------------------------------------------------------------------
-- Reviewer dashboard sample data (Job 5): fictional sources, articles, story
-- clusters and editorial drafts, so /admin/review has something to review
-- before the pipeline exists. Sources are inactive so ingestion (Job 6) never
-- tries to fetch these made-up feeds. model_name 'sample-data' marks drafts
-- that were written by hand, not by an LLM.
-- -----------------------------------------------------------------------------

do $$
declare
  s_woodgrove uuid; s_technews uuid; s_digest uuid; s_contoso uuid;
  s_journal uuid; s_health uuid; s_startup uuid; s_opinion uuid;
  a uuid[] := array[]::uuid[];
  c uuid;
  v_article uuid;
begin
  insert into public.sources (slug, name, source_type, homepage_url, feed_url, is_active) values
    ('sample-woodgrove-labs', 'Woodgrove Labs Blog', 'blog', 'https://labs.woodgrove.example', 'https://labs.woodgrove.example/feed.xml', false),
    ('sample-example-tech-news', 'Example Tech News', 'rss', 'https://news.example.com', 'https://news.example.com/rss', false),
    ('sample-research-digest', 'Sample Research Digest', 'newsletter', 'https://digest.example.org', 'https://digest.example.org/feed', false),
    ('sample-contoso-newsroom', 'Contoso Newsroom', 'blog', 'https://contoso.example/news', 'https://contoso.example/news/feed', false),
    ('sample-journal-example-medicine', 'Journal of Example Medicine', 'rss', 'https://jem.example.org', 'https://jem.example.org/rss', false),
    ('sample-example-health-news', 'Example Health News', 'rss', 'https://health.example.com', 'https://health.example.com/rss', false),
    ('sample-example-startup-daily', 'Example Startup Daily', 'rss', 'https://startups.example.com', 'https://startups.example.com/rss', false),
    ('sample-opinion-weekly', 'Example Opinion Weekly', 'rss', 'https://opinion.example.com', 'https://opinion.example.com/rss', false);

  select id into s_woodgrove from public.sources where slug = 'sample-woodgrove-labs';
  select id into s_technews  from public.sources where slug = 'sample-example-tech-news';
  select id into s_digest    from public.sources where slug = 'sample-research-digest';
  select id into s_contoso   from public.sources where slug = 'sample-contoso-newsroom';
  select id into s_journal   from public.sources where slug = 'sample-journal-example-medicine';
  select id into s_health    from public.sources where slug = 'sample-example-health-news';
  select id into s_startup   from public.sources where slug = 'sample-example-startup-daily';
  select id into s_opinion   from public.sources where slug = 'sample-opinion-weekly';

  -- ---------------------------------------------------------------------------
  -- Cluster 1: three articles, pending review.
  -- ---------------------------------------------------------------------------
  insert into public.story_clusters (title, status, importance_score, last_article_at)
  values ('Woodgrove Labs releases Canopy-2 open speech model', 'pending_review', 7, now() - interval '3 hours')
  returning id into c;

  insert into public.articles (source_id, url, canonical_url, title, author, published_at, excerpt, extracted_text, status)
  values (s_woodgrove, 'https://labs.woodgrove.example/blog/canopy-2', 'https://labs.woodgrove.example/blog/canopy-2',
    'Introducing Canopy-2: open speech recognition for 40 languages', 'Woodgrove Labs research team', now() - interval '6 hours',
    'Canopy-2 is our second open-weight speech recognition model, trained on 40 languages.',
    E'Today we are releasing Canopy-2, the second version of our open-weight speech recognition model. Canopy-2 transcribes 40 languages, up from 12 in the first release, and runs on a single consumer GPU.\n\nOn our internal benchmark of low-resource languages, Canopy-2 reduces word error rate by 31 percent compared with Canopy-1. The largest gains are in Swahili, Tagalog and Yoruba, where we added community-recorded training data collected with consent from paid contributors.\n\nCanopy-2 is still weaker than leading commercial systems on noisy audio such as phone calls, and we do not recommend it for medical or legal transcription without human review.\n\nWeights are available under the Example Open Licence. A hosted API will follow later this year.',
    'clustered')
  returning id into v_article;
  a := a || v_article;
  insert into public.cluster_articles (cluster_id, article_id, similarity, is_primary) values (c, v_article, 1, true);

  insert into public.articles (source_id, url, canonical_url, title, author, published_at, excerpt, extracted_text, status)
  values (s_technews, 'https://news.example.com/2026/woodgrove-canopy-2?utm_source=rss', 'https://news.example.com/2026/woodgrove-canopy-2',
    'Woodgrove''s Canopy-2 targets languages big speech models ignore', 'Sam Example', now() - interval '5 hours',
    'The open model focuses on languages with little training data.',
    E'Woodgrove Labs has released Canopy-2, an open speech recognition model that the company says handles 40 languages, with a focus on languages that have little recorded audio available for training.\n\nWoodgrove reports a 31 percent lower word error rate than its previous model on low-resource languages, measured on its own benchmark. The company has not yet submitted the model to independent leaderboards.\n\n"Open models matter most where commercial providers don''t invest," a Woodgrove spokesperson said. Independent researchers we spoke to welcomed the release but cautioned that internal benchmarks can overstate real-world accuracy.',
    'clustered')
  returning id into v_article;
  a := a || v_article;
  insert into public.cluster_articles (cluster_id, article_id, similarity) values (c, v_article, 0.91);

  insert into public.articles (source_id, url, canonical_url, title, author, published_at, excerpt, extracted_text, status)
  values (s_digest, 'https://digest.example.org/issues/212#canopy', 'https://digest.example.org/issues/212',
    'Canopy-2: what the numbers do and don''t show', null, now() - interval '3 hours',
    'A closer look at the Canopy-2 technical report.',
    E'The Canopy-2 technical report is refreshingly clear about its limits. The headline 31 percent improvement is an average across 28 low-resource languages; for high-resource languages such as English and Spanish, gains are small (2–4 percent).\n\nThe evaluation set was built by the same team that collected the training data, which raises the risk of overlap. The authors say they removed duplicates but have not released the evaluation set yet. Until they do, the results should be treated as promising but unverified.',
    'clustered')
  returning id into v_article;
  a := a || v_article;
  insert into public.cluster_articles (cluster_id, article_id, similarity) values (c, v_article, 0.84);

  insert into public.editorial_drafts (cluster_id, headline, summary, expanded_summary, suggested_categories,
    suggested_tags, importance_score, sources, input_article_ids, model_name, prompt_version,
    generation_status, generated_at)
  values (c,
    'Woodgrove Labs releases Canopy-2, an open speech model aimed at low-resource languages',
    'Woodgrove Labs has released Canopy-2, an open-weight speech recognition model covering 40 languages that runs on a single consumer GPU. The company reports 31 percent fewer transcription errors than its previous model on low-resource languages such as Swahili and Yoruba, based on its own benchmark. Gains on English are small, and the evaluation data has not yet been released for independent checks.',
    'Canopy-2 was trained partly on community-recorded audio gathered with consent from paid contributors. Woodgrove says it is still weaker than commercial systems on noisy audio such as phone calls and should not be used for medical or legal transcription without human review. Independent researchers welcomed the release but note that internal benchmarks can overstate real-world accuracy.',
    array['models-benchmarks', 'research'], array['Speech recognition', 'Open models', 'Multilingual'], 7,
    jsonb_build_array(
      jsonb_build_object('article_id', a[1], 'url', 'https://labs.woodgrove.example/blog/canopy-2'),
      jsonb_build_object('article_id', a[3], 'url', 'https://digest.example.org/issues/212')),
    a[1:3], 'sample-data', 'sample-v0', 'completed', now() - interval '2 hours');

  -- ---------------------------------------------------------------------------
  -- Cluster 2: two articles; the "model" suggested a category that doesn't exist.
  -- ---------------------------------------------------------------------------
  a := array[]::uuid[];
  insert into public.story_clusters (title, status, importance_score, last_article_at)
  values ('Contoso cuts AI inference prices', 'pending_review', 6, now() - interval '8 hours')
  returning id into c;

  insert into public.articles (source_id, url, canonical_url, title, author, published_at, excerpt, extracted_text, status)
  values (s_contoso, 'https://contoso.example/news/inference-pricing', 'https://contoso.example/news/inference-pricing',
    'Lower prices for AI inference on Contoso Cloud', 'Contoso Cloud team', now() - interval '10 hours',
    'We are reducing prices for hosted model inference by up to 25 percent.',
    E'Starting next month, Contoso Cloud will reduce prices for hosted AI model inference by up to 25 percent. The largest reduction applies to batch jobs that can wait up to 24 hours; real-time inference prices fall by 10 percent.\n\nThe new prices apply to all regions except government clouds. Existing committed-use discounts remain in place.',
    'clustered')
  returning id into v_article;
  a := a || v_article;
  insert into public.cluster_articles (cluster_id, article_id, similarity, is_primary) values (c, v_article, 1, true);

  insert into public.articles (source_id, url, canonical_url, title, author, published_at, excerpt, extracted_text, status)
  values (s_technews, 'https://news.example.com/2026/contoso-price-cut', 'https://news.example.com/2026/contoso-price-cut',
    'Contoso joins the AI price war', 'Alex Sample', now() - interval '8 hours',
    'The cut follows similar moves by rivals.',
    E'Contoso is cutting what it charges developers to run AI models on its cloud, by up to a quarter for batch work. The headline 25 percent figure applies only to jobs that can tolerate a day''s delay; interactive use drops by a tenth.\n\nAnalysts say the move follows similar reductions by rival providers and reflects cheaper hardware, not just competition.',
    'clustered')
  returning id into v_article;
  a := a || v_article;
  insert into public.cluster_articles (cluster_id, article_id, similarity) values (c, v_article, 0.88);

  insert into public.editorial_drafts (cluster_id, headline, summary, expanded_summary, suggested_categories,
    suggested_tags, importance_score, sources, input_article_ids, model_name, prompt_version,
    generation_status, generated_at)
  values (c,
    'Contoso Cloud cuts AI inference prices by up to 25 percent',
    'Contoso Cloud will lower prices for running hosted AI models from next month. The biggest cut, 25 percent, applies only to batch jobs that can wait up to a day, while real-time inference becomes 10 percent cheaper. Government cloud regions are excluded. Analysts link the move to cheaper hardware as well as similar price reductions by rival cloud providers.',
    null,
    array['big-tech', 'cloud-computing'], array['Pricing', 'Cloud', 'Inference'], 6,
    jsonb_build_array(
      jsonb_build_object('article_id', a[1], 'url', 'https://contoso.example/news/inference-pricing'),
      jsonb_build_object('article_id', a[2], 'url', 'https://news.example.com/2026/contoso-price-cut')),
    a[1:2], 'sample-data', 'sample-v0', 'completed', now() - interval '7 hours');

  -- ---------------------------------------------------------------------------
  -- Cluster 3: the draft cites a URL that isn't one of the cluster's articles,
  -- so the dashboard can show its warning.
  -- ---------------------------------------------------------------------------
  a := array[]::uuid[];
  insert into public.story_clusters (title, status, importance_score, last_article_at)
  values ('AI eye-screening tool trial in rural clinics', 'pending_review', 7, now() - interval '20 hours')
  returning id into c;

  insert into public.articles (source_id, url, canonical_url, title, author, published_at, excerpt, extracted_text, image_url, status)
  values (s_journal, 'https://jem.example.org/articles/eye-screening-rural', 'https://jem.example.org/articles/eye-screening-rural',
    'AI-assisted screening for diabetic eye disease in rural primary care: a 12-clinic study', 'L. Example, M. Sample et al.', now() - interval '26 hours',
    'A prospective study of an AI screening tool across 12 fictional rural clinics.',
    E'Background: Diabetic eye disease is under-diagnosed in rural areas with few eye specialists.\n\nMethods: Over nine months, nurses in 12 rural clinics photographed the eyes of 4,100 patients with diabetes. An AI tool graded the images, and every image was also graded by two specialists who did not see the AI result.\n\nResults: The tool identified 87 percent of cases that specialists judged to need referral, and correctly cleared 91 percent of patients without referable disease. About 6 percent of images were too poor for the tool to grade.\n\nLimitations: All clinics used the same camera model. Results may not transfer to other equipment or populations.',
    '/samples/sample-2.svg', 'clustered')
  returning id into v_article;
  a := a || v_article;
  insert into public.cluster_articles (cluster_id, article_id, similarity, is_primary) values (c, v_article, 1, true);

  insert into public.articles (source_id, url, canonical_url, title, author, published_at, excerpt, extracted_text, status)
  values (s_health, 'https://health.example.com/ai-eye-screening', 'https://health.example.com/ai-eye-screening',
    'AI eye checks could reach patients far from specialists', 'Jo Example', now() - interval '20 hours',
    'Nurses used an AI tool to screen for diabetic eye disease.',
    E'In a study across 12 rural clinics, nurses used an AI tool to check photos of patients'' eyes for signs of diabetic eye disease. The tool caught most cases that needed a specialist and cleared most healthy patients, the researchers report.\n\nThe authors stress that all clinics used one camera model and that the tool should support, not replace, referral pathways.',
    'clustered')
  returning id into v_article;
  a := a || v_article;
  insert into public.cluster_articles (cluster_id, article_id, similarity) values (c, v_article, 0.86);

  insert into public.editorial_drafts (cluster_id, headline, summary, expanded_summary, suggested_categories,
    suggested_tags, importance_score, sources, input_article_ids, model_name, prompt_version,
    generation_status, generated_at)
  values (c,
    'AI tool helps rural nurses screen for diabetic eye disease, 12-clinic study finds',
    'In a nine-month study across 12 rural clinics, nurses used an AI tool to screen eye photos from 4,100 patients with diabetes. Compared with two specialists, the tool flagged 87 percent of patients who needed referral and correctly cleared 91 percent of those who did not. About 6 percent of images could not be graded, and all clinics used the same camera.',
    'The researchers say the tool could help reach patients who live far from eye specialists, but should support existing referral pathways rather than replace them. Because every clinic used one camera model, the results may not hold for other equipment or patient groups.',
    array['science-medicine', 'practical-use-cases'], array['Healthcare', 'Medical imaging', 'Clinical study'], 7,
    jsonb_build_array(
      jsonb_build_object('article_id', a[1], 'url', 'https://jem.example.org/articles/eye-screening-rural'),
      jsonb_build_object('article_id', null, 'url', 'https://health.example.com/another-story')),
    a[1:2], 'sample-data', 'sample-v0', 'completed', now() - interval '19 hours');

  -- ---------------------------------------------------------------------------
  -- Cluster 4: one article whose text could not be extracted.
  -- ---------------------------------------------------------------------------
  a := array[]::uuid[];
  insert into public.story_clusters (title, status, importance_score, last_article_at)
  values ('Tailspin raises seed round for support agents', 'pending_review', 4, now() - interval '30 hours')
  returning id into c;

  insert into public.articles (source_id, url, canonical_url, title, published_at, excerpt, status)
  values (s_startup, 'https://startups.example.com/tailspin-seed', 'https://startups.example.com/tailspin-seed',
    'Tailspin raises $12M to build AI agents for customer support', now() - interval '30 hours',
    'Tailspin, which builds AI agents that resolve customer support tickets, has raised a $12 million seed round.',
    'clustered')
  returning id into v_article;
  a := a || v_article;
  insert into public.cluster_articles (cluster_id, article_id, similarity, is_primary) values (c, v_article, 1, true);

  insert into public.editorial_drafts (cluster_id, headline, summary, expanded_summary, suggested_categories,
    suggested_tags, importance_score, sources, input_article_ids, model_name, prompt_version,
    generation_status, generated_at)
  values (c,
    'Tailspin raises $12 million for AI agents that handle customer support tickets',
    'Tailspin, a startup building AI agents that resolve customer support tickets, has raised a $12 million seed round. The available report gives few details about the product, its customers or how often its agents hand tickets back to human staff, so claims about its performance cannot yet be checked against independent sources.',
    null,
    array['startups-funding'], array['Agents', 'Customer support', 'Funding'], 4,
    jsonb_build_array(jsonb_build_object('article_id', a[1], 'url', 'https://startups.example.com/tailspin-seed')),
    a[1:1], 'sample-data', 'sample-v0', 'completed', now() - interval '29 hours');

  -- ---------------------------------------------------------------------------
  -- Cluster 5: already rejected (review history).
  -- ---------------------------------------------------------------------------
  a := array[]::uuid[];
  insert into public.story_clusters (title, status, importance_score, last_article_at)
  values ('Opinion: is an AI winter coming?', 'rejected', 2, now() - interval '40 hours')
  returning id into c;

  insert into public.articles (source_id, url, canonical_url, title, author, published_at, excerpt, extracted_text, status)
  values (s_opinion, 'https://opinion.example.com/ai-winter', 'https://opinion.example.com/ai-winter',
    'Why I think an AI winter is coming', 'A. Columnist', now() - interval '40 hours',
    'A columnist argues that investment in AI will soon cool.',
    E'In this column I argue that investment in AI is about to cool sharply. I have no new data, but the mood at conferences feels different this year.',
    'clustered')
  returning id into v_article;
  a := a || v_article;
  insert into public.cluster_articles (cluster_id, article_id, similarity, is_primary) values (c, v_article, 1, true);

  insert into public.editorial_drafts (cluster_id, headline, summary, suggested_categories, suggested_tags,
    importance_score, sources, input_article_ids, model_name, prompt_version, generation_status,
    reviewer_status, reviewer_notes, generated_at, reviewed_at)
  values (c,
    'Columnist predicts an AI investment slowdown',
    'A columnist at Example Opinion Weekly argues that investment in AI is about to cool sharply, citing the mood at recent conferences rather than new data. The piece is an opinion and offers no figures to support the prediction, which is why readers should treat it as one view rather than a reported development.',
    array['startups-funding'], array['Opinion'], 2,
    jsonb_build_array(jsonb_build_object('article_id', a[1], 'url', 'https://opinion.example.com/ai-winter')),
    a[1:1], 'sample-data', 'sample-v0', 'completed',
    'rejected', 'Opinion piece with no new facts; not a development.', now() - interval '39 hours', now() - interval '38 hours');
end;
$$;
