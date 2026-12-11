import { v4 as uuidv4 } from 'uuid';
import { DbClient } from './client.js';
import { ingestEmail } from '../services/ingestion.js';
import { getOrCreateDefaultUser, seedStarterSnippets } from '../services/auth.js';
import {
  addDays,
  generateIcsFeed,
  getMondayOfWeek,
  toDateKey,
} from '../services/calendarUtils.js';

function hoursAgo(h: number): Date {
  return new Date(Date.now() - h * 60 * 60 * 1000);
}

function makeMinimalPdf(title: string, body: string): Buffer {
  const safeTitle = title.replace(/[()\\]/g, '');
  const safeBody = body.replace(/[()\\]/g, '');
  const content = `BT /F1 16 Tf 50 740 Td (${safeTitle}) Tj /F1 11 Tf 0 -28 Td (${safeBody}) Tj ET`;
  const pdf = `%PDF-1.4
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj
3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj
4 0 obj << /Length ${content.length} >> stream
${content}
endstream endobj
5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj
xref
0 6
0000000000 65535 f 
0000000009 00000 n 
0000000058 00000 n 
0000000115 00000 n 
0000000241 00000 n 
0000000390 00000 n 
trailer << /Size 6 /Root 1 0 R >>
startxref
458
%%EOF`;
  return Buffer.from(pdf, 'utf8');
}

export async function seedDemoDataIfEmpty(db: DbClient): Promise<boolean> {
  const user = await getOrCreateDefaultUser(db);

  const countRes = await db.query<{ count: string }>(
    `SELECT COUNT(*)::text AS count FROM threads WHERE user_id = $1`,
    [user.id]
  );
  if (Number(countRes.rows[0]?.count || 0) > 0) {
    return false;
  }

  const me = { name: user.display_name, address: user.email };

  // =========================================================================
  // 1. THE SCREENER (3 unscreened new senders waiting for your decision!)
  // =========================================================================
  await ingestEmail(db, {
    userId: user.id,
    from: { name: 'Lena Meyer', address: 'lena@atelier-nord.de' },
    to: [me],
    subject: 'Kickoff für das neue Brand-Design nächste Woche?',
    html: `<p>Hi ${user.display_name},</p>
      <p>wir haben gestern im Studio die ersten Moodboards für euer neues Produkt zusammengestellt und ich würde dir gern am Dienstag um 10:30 Uhr kurz die Richtung zeigen.</p>
      <p>Im Anhang findest du schon mal die kurze Übersicht als PDF. Passt dir Dienstag?</p>
      <p>Liebe Grüße,<br/>Lena</p>`,
    receivedAt: hoursAgo(0.4),
    forceBox: 'pending',
    attachments: [
      {
        filename: 'Brand-Moodboard-Uebersicht.pdf',
        contentType: 'application/pdf',
        content: makeMinimalPdf(
          'Atelier Nord - Brand Moodboard',
          'Warm ivory canvas, cobalt ink accents, calm editorial typography for HOI.'
        ),
      },
    ],
  });

  await ingestEmail(db, {
    userId: user.id,
    from: { name: 'Dense Discovery', address: 'kai@densediscovery.com' },
    to: [me],
    subject: 'Issue #318: Ruhige Software, Indie-Web & warum E-Mail wieder Spaß macht',
    html: `<h2>Ruhige Software statt Benachrichtigungs-Stress</h2>
      <p>Diese Woche schauen wir uns an, warum immer mehr Entwickler ihre digitalen Werkzeuge wieder selbst hosten – von RSS-Readern bis zu eigenen E-Mail-Workflows.</p>
      <blockquote>„Gute Software respektiert deine Aufmerksamkeit. Sie schreit dich nicht mit roten Badges an.“</blockquote>
      <p>Außerdem: 5 lesenswerte Essays über Open-Source-Design, Typografie im Web und langlebige Produkte.</p>
      <p style="font-size:12px"><a href="https://densediscovery.com/unsubscribe?id=318">Newsletter abbestellen (Unsubscribe)</a></p>
      <img src="https://open.substack.com/pub/dense/track?id=99812" width="1" height="1" alt="" />
      <img src="https://pixel.mailchimp.com/beacon/open.gif?u=123" width="1" height="1" alt="" />`,
    receivedAt: hoursAgo(1.2),
    forceBox: 'pending',
  });

  await ingestEmail(db, {
    userId: user.id,
    from: { name: 'Alex von ScaleLeads AI', address: 'alex@scale-leads-fast.io' },
    to: [me],
    subject: 'Kurze Frage zu eurer B2B-Pipeline (10x mehr Meetings!)',
    html: `<p>Hey!</p>
      <p>Ich bin über dein Profil gestolpert und wollte fragen, ob du nächste Woche 15 Minuten Zeit für eine unverbindliche Demo unserer KI-Outreach-Plattform hast?</p>
      <p>Wir garantieren 47% höhere Antwortraten in 14 Tagen! Einfach kurz „Ja“ antworten.</p>
      <img src="https://track.hubspot.com/__ptq.gif?a=88123&id=xyz" width="1" height="1" alt="" />
      <img src="https://links.mixmax.com/pixel/open/991234.png" width="1" height="1" alt="" />
      <img src="https://r.superhuman.com/open/abc123.gif" style="display:none;width:1px;height:1px" alt="" />`,
    receivedAt: hoursAgo(2.5),
    forceBox: 'pending',
  });

  // =========================================================================
  // 2. IMBOX — New For You + Previously Seen + Reply Later + Set Aside
  // =========================================================================
  const kickoff = await ingestEmail(db, {
    userId: user.id,
    rfcMessageId: '<msg-jonas-1@keller-dev.de>',
    from: { name: 'Jonas Keller', address: 'jonas@keller-dev.de' },
    to: [me],
    subject: 'HOI auf Cloudron: Deployment-Checkliste & DNS-Setup',
    html: `<p>Hey ${user.display_name},</p>
      <p>ich habe gerade das Cloudron-Testsystem aufgesetzt. SPF, DKIM und DMARC sind grün und die Addons <code>postgresql</code>, <code>redis</code>, <code>recvmail</code>, <code>sendmail</code> und <code>oidc</code> laufen sauber.</p>
      <p>Kannst du dir kurz die angehängte Architektur-Notiz anschauen und mir sagen, ob wir noch <strong>HOI World</strong> direkt unter <code>/world</code> freischalten sollen?</p>
      <p>LG Jonas</p>
      <img src="https://track.customer.io/open/hoi-check.gif" width="1" height="1" alt="" />`,
    receivedAt: hoursAgo(3),
    forceBox: 'imbox',
    forceSeen: false,
    attachments: [
      {
        filename: 'Cloudron-Deployment-Checkliste.pdf',
        contentType: 'application/pdf',
        content: makeMinimalPdf(
          'HOI Cloudron Deployment Checkliste',
          '1. postgresql + redis  2. recvmail + sendmail  3. oidc SSO  4. localstorage /app/data'
        ),
      },
      {
        filename: 'dns-records.txt',
        contentType: 'text/plain',
        content: Buffer.from(
          'SPF: v=spf1 a mx ~all\nDMARC: v=DMARC1; p=quarantine;\nDKIM: cloudron._domainkey -> verified\n',
          'utf8'
        ),
      },
    ],
  });

  // Add a second message in the same thread
  await ingestEmail(db, {
    userId: user.id,
    rfcMessageId: '<msg-jonas-2@keller-dev.de>',
    inReplyTo: '<msg-jonas-1@keller-dev.de>',
    from: { name: 'Jonas Keller', address: 'jonas@keller-dev.de' },
    to: [me],
    subject: 'Re: HOI auf Cloudron: Deployment-Checkliste & DNS-Setup',
    html: `<p>Nachtrag: Der RSS-Feed unter <code>/world/feed.xml</code> funktioniert auch schon – wir können also direkt Artikel per Mail an <code>world@</code> publizieren!</p>`,
    receivedAt: hoursAgo(0.8),
    forceBox: 'imbox',
    forceSeen: false,
  });

  // Add a Private Note & a Clip on Jonas's thread, plus persistent relationship note on Jonas
  await db.query(
    `UPDATE senders SET notes = $1 WHERE user_id = $2 AND LOWER(email) = LOWER($3)`,
    [
      'Cloudron- & DevOps-Partner (Zürich). Bevorzugt knappe Checklisten und konkrete Zeitfenster am Vormittag.',
      user.id,
      'jonas@keller-dev.de',
    ]
  );

  await db.query(
    `INSERT INTO notes (id, user_id, thread_id, content) VALUES ($1, $2, $3, $4)`,
    [
      uuidv4(),
      user.id,
      kickoff.threadId,
      'Unbedingt vor dem Go-Live noch das Cloudron-Backup-Intervall auf täglich 03:00 Uhr stellen und OIDC-Redirect prüfen.',
    ]
  );

  await db.query(
    `INSERT INTO clips (id, user_id, thread_id, message_id, sender_email, sender_name, thread_subject, quote_text, note)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      uuidv4(),
      user.id,
      kickoff.threadId,
      kickoff.messageId,
      'jonas@keller-dev.de',
      'Jonas Keller',
      'HOI auf Cloudron: Deployment-Checkliste & DNS-Setup',
      'SPF, DKIM und DMARC sind grün und die Addons postgresql, redis, recvmail, sendmail und oidc laufen sauber.',
      'Cloudron Mail-Status bestätigt',
    ]
  );

  // Fizzy-inspired Golden Ticket & Steps checklist on Jonas's deployment thread
  await db.query(`UPDATE threads SET is_golden = TRUE WHERE id = $1`, [kickoff.threadId]);
  await db.query(`UPDATE messages SET reactions = $1::jsonb WHERE id = $2`, [
    JSON.stringify(['👍']),
    kickoff.messageId,
  ]);
  const seedSteps = [
    { title: 'SPF, DKIM und DMARC in Cloudron geprüft', completed: true, position: 0 },
    { title: 'Backup-Intervall auf täglich 03:00 Uhr stellen', completed: false, position: 1 },
    { title: 'HOI World unter /world freischalten', completed: false, position: 2 },
  ];
  for (const st of seedSteps) {
    await db.query(
      `INSERT INTO thread_steps (id, user_id, thread_id, title, completed, position)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [uuidv4(), user.id, kickoff.threadId, st.title, st.completed, st.position]
    );
  }

  // Thread 2 in Imbox (New For You + in Reply Later stack)
  const mira = await ingestEmail(db, {
    userId: user.id,
    from: { name: 'Mira Lindner', address: 'mira@produktkreis.ch' },
    to: [me],
    subject: 'Feedback zur ersten HOI-Version & Einladung zum Kaffee in Zürich',
    html: `<p>Hoi ${user.display_name}!</p>
      <p>Der Name <strong>HOI</strong> ist einfach genial – kurz, herzlich und sofort im Kopf. Besonders den Screener und die aufgeklappte Feed-Ansicht finde ich richtig entspannend.</p>
      <p>Bist du Ende des Monats zufällig wieder in Zürich? Würde mich mega freuen auf einen Kaffee im Viadukt!</p>
      <p>Liebe Grüße,<br/>Mira</p>`,
    receivedAt: hoursAgo(5),
    forceBox: 'imbox',
    forceSeen: false,
  });

  await db.query(
    `UPDATE threads SET is_reply_later = TRUE WHERE id = $1`,
    [mira.threadId]
  );

  // Thread 3 in Imbox (Previously Seen + Reply Later + real .ics invite attachment!)
  const nextWed = addDays(getMondayOfWeek(new Date()), 9);
  const reviewStart = new Date(nextWed.getFullYear(), nextWed.getMonth(), nextWed.getDate(), 14, 0, 0);
  const reviewEnd = new Date(nextWed.getFullYear(), nextWed.getMonth(), nextWed.getDate(), 15, 0, 0);
  const sampleIcs = generateIcsFeed(
    [
      {
        id: 'invite-q1-review',
        title: 'Q1-Architektur-Review mit Tim',
        location: 'Jitsi / Zürich',
        notes: 'Architektur-Review für HOI & Cloudron Packaging',
        start_at: reviewStart.toISOString(),
        end_at: reviewEnd.toISOString(),
        all_day: false,
      },
    ],
    'Einladung'
  );

  const tim = await ingestEmail(db, {
    userId: user.id,
    from: { name: 'Tim Berger', address: 'tim@bergwerk.io' },
    to: [me],
    subject: 'Terminvorschläge für unser Q1-Architektur-Review',
    html: `<p>Hi ${user.display_name},</p>
      <p>hier meine drei freien Slots nächste Woche für das Review:</p>
      <ul>
        <li>Mittwoch, 14:00 – 15:00 Uhr</li>
        <li>Donnerstag, 10:00 – 11:30 Uhr</li>
        <li>Freitag, 09:30 – 10:30 Uhr</li>
      </ul>
      <p>Den Favoriten am Mittwoch habe ich dir schon als <code>.ics</code> angehängt – sag kurz Bescheid, ob er passt.</p>
      <p>Viele Grüße, Tim</p>`,
    receivedAt: hoursAgo(18),
    forceBox: 'imbox',
    forceSeen: true,
    attachments: [
      {
        filename: 'Q1-Architektur-Review.ics',
        contentType: 'text/calendar',
        content: Buffer.from(sampleIcs, 'utf8'),
      },
    ],
  });

  await db.query(
    `UPDATE threads SET is_reply_later = TRUE WHERE id = $1`,
    [tim.threadId]
  );

  // Thread 4 in Imbox (Previously Seen + Set Aside — travel reference!)
  const hotel = await ingestEmail(db, {
    userId: user.id,
    from: { name: 'Boutique Hotel Lindenhof', address: 'rezeption@lindenhof-berlin.de' },
    to: [me],
    subject: 'Deine Reservierung in Berlin – Check-in Code & WLAN',
    html: `<p>Herzlich willkommen im Hotel Lindenhof!</p>
      <p><strong>Check-in:</strong> Donnerstag ab 15:00 Uhr<br/>
      <strong>Tür-PIN (24h):</strong> <code>4829#</code><br/>
      <strong>Buchungsnummer:</strong> LH-2026-8841<br/>
      <strong>Adresse:</strong> Linienstraße 142, 10115 Berlin</p>
      <p>Wir freuen uns auf deinen Besuch!</p>`,
    receivedAt: hoursAgo(26),
    forceBox: 'imbox',
    forceSeen: true,
  });

  await db.query(
    `UPDATE threads SET is_set_aside = TRUE WHERE id = $1`,
    [hotel.threadId]
  );

  // Thread 5 in Imbox (Previously Seen — quiet & clean)
  await ingestEmail(db, {
    userId: user.id,
    from: { name: 'Clara Hoffmann', address: 'clara@studio-hoffmann.de' },
    to: [me],
    subject: 'Danke für die schnelle Rückmeldung!',
    html: `<p>Perfekt, danke dir! Dann halten wir das genau so fest und melden uns nach dem Release wieder.</p><p>Beste Grüße, Clara</p>`,
    receivedAt: hoursAgo(44),
    forceBox: 'imbox',
    forceSeen: true,
  });

  // Thread 6: Scheduled Bubble Up (hidden from Imbox until future timestamp)
  const tax = await ingestEmail(db, {
    userId: user.id,
    from: { name: 'Steuerbüro König', address: 'kanzlei@koenig-steuer.de' },
    to: [me],
    subject: 'Unterlagen für den Jahresabschluss bis nächste Woche',
    html: `<p>Hallo ${user.display_name},</p>
      <p>kurze Erinnerung: Bitte lade uns die Belege für Q4 bis Ende nächster Woche im Mandantenportal hoch, damit wir alles sauber abschließen können.</p>
      <p>Viele Grüße,<br/>Sarah König</p>`,
    receivedAt: hoursAgo(50),
    forceBox: 'imbox',
    forceSeen: true,
  });

  await db.query(
    `UPDATE threads SET bubble_up_at = $1 WHERE id = $2`,
    [new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(), tax.threadId]
  );

  // =========================================================================
  // 3. THE FEED (Expanded calm reading stream for newsletters!)
  // =========================================================================
  await ingestEmail(db, {
    userId: user.id,
    from: { name: 'Self-Host Weekly', address: 'newsletter@selfhostweekly.org' },
    to: [me],
    subject: 'Ausgabe #142: Cloudron 9, Open-Source-Mail & warum lokale Datenbanken gewinnen',
    html: `<p>Willkommen zu einer neuen Ausgabe von <strong>Self-Host Weekly</strong>! Diese Woche dreht sich alles um digitale Souveränität ohne Wartungs-Albtraum.</p>
      <h3>1. Warum IMAP nicht für moderne Workflows gebaut wurde</h3>
      <p>Das IMAP-Protokoll stammt aus den 1980er-Jahren. Features wie Absender-Screening, Thread-Umbenennung, Private Notizen oder Bubble-Up-Wiedervorlagen lassen sich nur sauber abbilden, wenn die Web-App eine eigene PostgreSQL-Datenbank als Source of Truth führt und IMAP lediglich als Transport-Eingang nutzt.</p>
      <h3>2. Spy-Pixel sind allgegenwärtig</h3>
      <p>Über 65% aller kommerziellen Newsletter enthalten unsichtbare 1×1-Pixel, die Uhrzeit, Standort und Gerät beim Öffnen melden. Ein eingebauter Sanitizer plus signierter Image-Proxy schiebt dem sofort einen Riegel vor.</p>
      <p>Viel Spaß beim Lesen – und bis nächsten Sonntag!</p>
      <p style="font-size:12px"><a href="https://selfhostweekly.org/unsubscribe?email=hallo">Newsletter abbestellen</a></p>
      <img src="https://trk.klclick.com/o/weekly142.gif" width="1" height="1" alt="" />`,
    receivedAt: hoursAgo(6),
    forceBox: 'feed',
    forceSeen: false,
  });

  await ingestEmail(db, {
    userId: user.id,
    from: { name: 'Typografie & Interface', address: 'hello@typecraft.design' },
    to: [me],
    subject: 'Die Rückkehr warmer Papier-Oberflächen im UI-Design',
    html: `<p>Jahrelang sahen Produktivitäts-Apps wie sterile Dashboards aus: hartes Reinweiß, kühles Grau, überladene Sidebars. Doch Lesen ist eine ruhige Tätigkeit.</p>
      <p>Ein Hauch warmes Elfenbein (<code>#FAF8F5</code>), großzügiger Zeilenabstand und klare typografische Kontraste reduzieren visuelle Ermüdung spürbar – besonders bei Werkzeugen wie E-Mail, die wir täglich nutzen.</p>
      <p>Tipp der Woche: Kombiniere eine geometrische Sans-Serif für Navigation mit einer feinen Serifenschrift für längere Texte im Lesefeed.</p>
      <img src="https://open.convertkit-mail.com/track/typecraft99" width="1" height="1" alt="" />`,
    receivedAt: hoursAgo(22),
    forceBox: 'feed',
    forceSeen: true,
  });

  // =========================================================================
  // 4. PAPER TRAIL (Receipts, invoices, shipping confirmations + Bundling)
  // =========================================================================
  await ingestEmail(db, {
    userId: user.id,
    from: { name: 'Hetzner Cloud Billing', address: 'billing@hetzner.com' },
    to: [me],
    subject: 'Rechnung #2026-12-90412 – Cloudron Server CX32 (11,42 €)',
    html: `<p>Guten Tag,</p>
      <p>anbei erhalten Sie Ihre monatliche Rechnung für Ihren Cloud-Server <strong>hoi-cloudron-01</strong>.</p>
      <p><strong>Rechnungsbetrag:</strong> 11,42 € (inkl. 19% MwSt.)<br/>
      <strong>Leistungszeitraum:</strong> 01.12.2026 – 31.12.2026<br/>
      <strong>Status:</strong> Bezahlt per SEPA-Lastschrift</p>`,
    receivedAt: hoursAgo(9),
    forceBox: 'paper_trail',
    forceSeen: true,
    attachments: [
      {
        filename: 'Hetzner-Rechnung-2026-12.pdf',
        contentType: 'application/pdf',
        content: makeMinimalPdf(
          'Hetzner Cloud - Rechnung 2026-12-90412',
          'Server CX32 (hoi-cloudron-01) - Gesamtbetrag: 11,42 EUR - Bezahlt'
        ),
      },
    ],
  });

  await ingestEmail(db, {
    userId: user.id,
    from: { name: 'Hetzner Cloud Billing', address: 'billing@hetzner.com' },
    to: [me],
    subject: 'Storage Box BX11 Snapshot-Bericht & Beleg (3,81 €)',
    html: `<p>Guten Tag,</p>
      <p>der monatliche Backup-Beleg für Ihre <strong>Storage Box BX11</strong> liegt bereit.</p>
      <p><strong>Betrag:</strong> 3,81 € · <strong>Status:</strong> Bezahlt</p>`,
    receivedAt: hoursAgo(42),
    forceBox: 'paper_trail',
    forceSeen: true,
    attachments: [
      {
        filename: 'Hetzner-StorageBox-2026-11.pdf',
        contentType: 'application/pdf',
        content: makeMinimalPdf(
          'Hetzner Storage Box BX11 - Beleg',
          'Backup-Storage - 3,81 EUR - Bezahlt'
        ),
      },
    ],
  });

  await db.query(
    `UPDATE senders SET is_bundled = TRUE WHERE user_id = $1 AND LOWER(email) = LOWER($2)`,
    [user.id, 'billing@hetzner.com']
  );

  await ingestEmail(db, {
    userId: user.id,
    from: { name: 'Deutsche Bahn Buchungsservice', address: 'buchungsbestaetigung@bahn.de' },
    to: [me],
    subject: 'Ihre Buchungsbestätigung: ICE 704 München Hbf → Berlin Hbf (Auftrag 9X4K2P)',
    html: `<p>Vielen Dank für Ihre Buchung bei der Deutschen Bahn.</p>
      <p><strong>Verbindung:</strong> ICE 704 · Abfahrt 08:55 Uhr · Ankunft 12:52 Uhr<br/>
      <strong>Sitzplatz:</strong> Wagen 11, Platz 42 (Ruhebereich, Fenster)<br/>
      <strong>Auftragsnummer:</strong> 9X4K2P</p>`,
    receivedAt: hoursAgo(30),
    forceBox: 'paper_trail',
    forceSeen: true,
    attachments: [
      {
        filename: 'DB-OnlineTicket-9X4K2P.pdf',
        contentType: 'application/pdf',
        content: makeMinimalPdf(
          'Deutsche Bahn Online-Ticket 9X4K2P',
          'ICE 704 Muenchen Hbf -> Berlin Hbf | Wagen 11 Platz 42 Ruhebereich'
        ),
      },
    ],
  });

  await ingestEmail(db, {
    userId: user.id,
    from: { name: 'INWX Domain-Robot', address: 'noreply@inwx.de' },
    to: [me],
    subject: 'Domain-Verlängerung bestätigt: hoi.example (1 Jahr)',
    html: `<p>Die Domain <strong>hoi.example</strong> wurde automatisch um 12 Monate verlängert. Es ist keine weitere Aktion erforderlich.</p>`,
    receivedAt: hoursAgo(72),
    forceBox: 'paper_trail',
    forceSeen: true,
  });

  // Outbound thread awaiting reply ("Warten auf Antwort")
  const waitingThread = await ingestEmail(db, {
    userId: user.id,
    from: me,
    to: [{ name: 'David Meier', address: 'david@architektur-zuerich.ch' }],
    subject: 'Angebot & Zeitplan für Q1-Migration – passt das so?',
    html: `<p>Hoi David,</p>
      <p>ich habe dir heute Morgen den aktualisierten Zeitplan samt Cloudron-Migration geschickt. Gibst du mir kurz Bescheid, ob der 18. Januar für euer Team passt?</p>
      <p>Liebe Grüße,<br/>${user.display_name}</p>`,
    receivedAt: hoursAgo(36),
    direction: 'outbound',
    forceBox: 'sent',
    forceSeen: true,
  });

  await db.query(
    `UPDATE threads
     SET is_waiting_on = TRUE,
         waiting_since = $1,
         primary_sender_email = 'david@architektur-zuerich.ch',
         primary_sender_name = 'David Meier'
     WHERE id = $2`,
    [hoursAgo(36).toISOString(), waitingThread.threadId]
  );

  // =========================================================================
  // 5. HOI WORLD (Initial published blog post + subscriber)
  // =========================================================================
  await db.query(
    `INSERT INTO world_posts (id, user_id, slug, title, content_html, content_text, excerpt, published, published_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE, $8)`,
    [
      uuidv4(),
      user.id,
      'hallo-welt-mit-hoi',
      'Hallo Welt – warum E-Mail wieder ruhig sein darf',
      `<p>Willkommen auf meinem <strong>HOI World</strong> Blog! Jeder Beitrag hier entsteht ganz einfach, indem ich eine E-Mail an <code>world@</code> schreibe oder direkt im HOI-Editor veröffentliche.</p>
      <p>Kein CMS-Overkill, keine Tracking-Skripte, sondern einfach klare Gedanken – automatisch als Webseite und als sauberer RSS-Feed unter <code>/world/feed.xml</code>.</p>
      <p>Die Idee hinter HOI ist simpel: <em>Du</em> entscheidest im Screener, wer in deine Imbox darf. Newsletter fließen entspannt in The Feed, Rechnungen landen im Paper Trail, und Spy-Pixel bleiben draußen.</p>`,
      'Willkommen auf meinem HOI World Blog! Jeder Beitrag hier entsteht ganz einfach per E-Mail an world@.',
      'Willkommen auf meinem HOI World Blog! Jeder Beitrag entsteht per E-Mail – ohne CMS-Overkill und automatisch mit RSS-Feed.',
      hoursAgo(12).toISOString(),
    ]
  );

  await db.query(
    `INSERT INTO world_subscribers (id, user_id, email, confirmed) VALUES ($1, $2, $3, TRUE)`,
    [uuidv4(), user.id, 'mira@produktkreis.ch']
  );

  // =========================================================================
  // 6. HOI CALENDAR (Day Horizontal Timeline, Week Spread, Linear Year View)
  // =========================================================================
  const calPersonalId = uuidv4();
  const calWorkId = uuidv4();
  const calTripsId = uuidv4();

  await db.query(
    `INSERT INTO calendars (id, user_id, name, color, visible, is_default, position) VALUES
       ($1, $4, 'Persönlich', '#1d4ed8', TRUE, TRUE, 0),
       ($2, $4, 'Arbeit', '#246a49', TRUE, FALSE, 1),
       ($3, $4, 'Reisen & Highlights', '#b85d14', TRUE, FALSE, 2)`,
    [calPersonalId, calWorkId, calTripsId, user.id]
  );

  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const weekMon = getMondayOfWeek(today);
  const year = today.getFullYear();

  const at = (base: Date, h: number, m = 0) =>
    new Date(base.getFullYear(), base.getMonth(), base.getDate(), h, m, 0, 0).toISOString();
  const dayStart = (y: number, mo: number, d: number) =>
    new Date(y, mo - 1, d, 0, 0, 0, 0).toISOString();
  const dayEnd = (y: number, mo: number, d: number) =>
    new Date(y, mo - 1, d, 23, 59, 59, 0).toISOString();

  const seedCalEvents = [
    // Today — clean horizontal timeline with clear Focus Gaps!
    {
      cal: calWorkId,
      threadId: kickoff.threadId,
      title: 'Cloudron Deployment-Review mit Jonas',
      location: 'Jitsi / Zürich',
      notes: 'SPF/DKIM, Backup-Intervall & HOI World durchgehen.',
      start: at(today, 9, 30),
      end: at(today, 10, 30),
      allDay: false,
      maybe: false,
      circled: true,
      countdown: false,
    },
    {
      cal: calPersonalId,
      threadId: mira.threadId,
      title: 'Kaffee mit Mira im Viadukt',
      location: 'Café Viadukt, Zürich',
      notes: 'Erstes Feedback zur HOI-Beta besprechen.',
      start: at(today, 13, 0),
      end: at(today, 14, 0),
      allDay: false,
      maybe: false,
      circled: false,
      countdown: false,
    },
    {
      cal: calWorkId,
      threadId: null,
      title: 'Deep Work: HOI Calendar Feinschliff',
      location: 'Studio',
      notes: 'Jahresansicht & Tastaturkürzel testen.',
      start: at(today, 15, 30),
      end: at(today, 17, 30),
      allDay: false,
      maybe: false,
      circled: false,
      countdown: false,
    },
    // This week — Maybe event, Multi-day span, Countdown!
    {
      cal: calPersonalId,
      threadId: null,
      title: 'Abendessen mit Clara?',
      location: 'Kreis 4',
      notes: 'Noch offen je nach Wetter.',
      start: at(addDays(today, 1), 19, 0),
      end: at(addDays(today, 1), 21, 0),
      allDay: false,
      maybe: true,
      circled: false,
      countdown: false,
    },
    {
      cal: calTripsId,
      threadId: null,
      title: 'Berlin Kurztrip (Hotel Lindenhof)',
      location: 'Berlin',
      notes: 'ICE 704 · Check-in ab 15:00 Uhr.',
      start: dayStart(
        addDays(today, 2).getFullYear(),
        addDays(today, 2).getMonth() + 1,
        addDays(today, 2).getDate()
      ),
      end: dayEnd(
        addDays(today, 4).getFullYear(),
        addDays(today, 4).getMonth() + 1,
        addDays(today, 4).getDate()
      ),
      allDay: true,
      maybe: false,
      circled: true,
      countdown: true,
    },
    {
      cal: calWorkId,
      threadId: null,
      title: 'HOI v1.0 Public Launch',
      location: 'Cloudron App Store',
      notes: 'Release Notes & HOI World Post publizieren.',
      start: dayStart(
        addDays(today, 14).getFullYear(),
        addDays(today, 14).getMonth() + 1,
        addDays(today, 14).getDate()
      ),
      end: dayEnd(
        addDays(today, 14).getFullYear(),
        addDays(today, 14).getMonth() + 1,
        addDays(today, 14).getDate()
      ),
      allDay: true,
      maybe: false,
      circled: true,
      countdown: true,
    },
    // Year View (Linear Wall-Planner multi-day & milestone arcs across the whole year!)
    {
      cal: calTripsId,
      threadId: null,
      title: 'Skitage Engadin',
      location: 'Sils Maria',
      notes: 'Langlauf & Hütte.',
      start: dayStart(year, 2, 12),
      end: dayEnd(year, 2, 16),
      allDay: true,
      maybe: false,
      circled: false,
      countdown: false,
    },
    {
      cal: calWorkId,
      threadId: null,
      title: 'Spring Retreat & Roadmap',
      location: 'Tessin',
      notes: 'Ruhige Planungswoche fürs Team.',
      start: dayStart(year, 4, 20),
      end: dayEnd(year, 4, 24),
      allDay: true,
      maybe: false,
      circled: true,
      countdown: false,
    },
    {
      cal: calWorkId,
      threadId: null,
      title: 'Indie Web Konferenz?',
      location: 'Amsterdam',
      notes: 'Tickets noch unverbindlich vorgemerkt.',
      start: dayStart(year, 6, 4),
      end: dayEnd(year, 6, 6),
      allDay: true,
      maybe: true,
      circled: false,
      countdown: false,
    },
    {
      cal: calTripsId,
      threadId: null,
      title: 'Sommerferien Graubünden',
      location: 'Val Bregaglia',
      notes: 'Offline-Woche in den Bergen.',
      start: dayStart(year, 7, 18),
      end: dayEnd(year, 7, 28),
      allDay: true,
      maybe: false,
      circled: true,
      countdown: false,
    },
    {
      cal: calTripsId,
      threadId: null,
      title: 'Herbstwanderung Wallis',
      location: 'Val d’Anniviers',
      notes: 'Hütten-Tour.',
      start: dayStart(year, 10, 8),
      end: dayEnd(year, 10, 12),
      allDay: true,
      maybe: false,
      circled: false,
      countdown: false,
    },
    {
      cal: calPersonalId,
      threadId: null,
      title: 'Jahresausklang & Familie',
      location: 'Zürich',
      notes: 'Ruhige Tage zwischen den Jahren.',
      start: dayStart(year, 12, 24),
      end: dayEnd(year, 12, 29),
      allDay: true,
      maybe: false,
      circled: true,
      countdown: false,
    },
  ];

  for (const ev of seedCalEvents) {
    await db.query(
      `INSERT INTO calendar_events (
         id, user_id, calendar_id, thread_id, title, notes, location,
         start_at, end_at, all_day, is_maybe, is_circled, show_countdown, recurrence
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'none')`,
      [
        uuidv4(),
        user.id,
        ev.cal,
        ev.threadId,
        ev.title,
        ev.notes,
        ev.location,
        ev.start,
        ev.end,
        ev.allDay,
        ev.maybe,
        ev.circled,
        ev.countdown,
      ]
    );
  }

  // Day Labels & Today's Daily Journal
  await db.query(
    `INSERT INTO calendar_day_meta (id, user_id, day_date, label, journal) VALUES
       ($1, $4, $5, 'Fokus-Tag', 'Ruhiger Vormittag vor dem Review mit Jonas. Zwei Stunden am Stück für HOI Calendar reserviert – fühlt sich gut an, ohne Meetings dazwischen.'),
       ($2, $4, $6, 'Zürich', ''),
       ($3, $4, $7, 'Reisetag', '')`,
    [
      uuidv4(),
      uuidv4(),
      uuidv4(),
      user.id,
      toDateKey(today),
      toDateKey(addDays(today, 1)),
      toDateKey(addDays(today, 2)),
    ]
  );

  // Sometime This Week (Flexible Weekly To-Dos)
  const weekStartKey = toDateKey(weekMon);
  const weeklyItems = [
    { title: 'Cloudron DNS-Einträge für world@ gegenprüfen', completed: true, pos: 0 },
    { title: 'SBB Halbtax-Verlängerung prüfen', completed: false, pos: 1 },
    { title: 'Buch „Calm Technology“ bestellen', completed: false, pos: 2 },
  ];
  for (const item of weeklyItems) {
    await db.query(
      `INSERT INTO calendar_weekly_todos (id, user_id, week_start, title, completed, position)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [uuidv4(), user.id, weekStartKey, item.title, item.completed, item.pos]
    );
  }

  // Habits + Check-ins this week
  const habitRun = uuidv4();
  const habitRead = uuidv4();
  const habitDeep = uuidv4();
  await db.query(
    `INSERT INTO calendar_habits (id, user_id, name, emoji, color, position) VALUES
       ($1, $4, 'Bewegung', '🏃', '#246a49', 0),
       ($2, $4, '20 Min. Lesen', '📖', '#1d4ed8', 1),
       ($3, $4, 'Fokusblock', '🎯', '#b85d14', 2)`,
    [habitRun, habitRead, habitDeep, user.id]
  );

  const habitCheckDays = [
    { habit: habitRun, day: toDateKey(weekMon) },
    { habit: habitRun, day: toDateKey(addDays(weekMon, 2)) },
    { habit: habitRead, day: toDateKey(weekMon) },
    { habit: habitRead, day: toDateKey(addDays(weekMon, 1)) },
    { habit: habitRead, day: toDateKey(today) },
    { habit: habitDeep, day: toDateKey(today) },
  ];
  for (const log of habitCheckDays) {
    await db.query(
      `INSERT INTO calendar_habit_logs (id, user_id, habit_id, day_date)
       VALUES ($1, $2, $3, $4) ON CONFLICT (habit_id, day_date) DO NOTHING`,
      [uuidv4(), user.id, log.habit, log.day]
    );
  }

  // One completed Time Track block earlier today
  await db.query(
    `INSERT INTO calendar_time_entries (id, user_id, title, category, started_at, ended_at, notes)
     VALUES ($1, $2, 'Morgen-Triage & Screener', 'Fokus', $3, $4, 'Alle neuen Absender gescreent.')`,
    [uuidv4(), user.id, at(today, 8, 15), at(today, 9, 0)]
  );

  await seedStarterSnippets(db, user.id);

  return true;
}
