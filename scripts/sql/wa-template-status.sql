-- Read only (Saleh, 17 Dec 2026: «هل انقبلت القوالب؟»). What the database shows about each WhatsApp
-- template: messages the system sent with it (Meta accepts a template message only once the template
-- is APPROVED), and client messages still waiting or failed with Meta's error code
-- (132001 / 132015 / 132016 = the template isn't approved / is paused). No phone numbers, no texts.
select 'sent' as source, m.template as name, m.status, count(*) as n,
       max(m.sent_at) as latest, max(m.error) as error
from public.wa_messages m
where m.direction = 'out' and m.template is not null
group by m.template, m.status
union all
select 'queue' as source, c.kind as name, c.status, count(*) as n,
       max(c.created_at) as latest, max(c.last_error) as error
from public.client_messages c
where c.created_at > now() - interval '30 days'
group by c.kind, c.status, c.last_error
order by 1, 2, 3;
