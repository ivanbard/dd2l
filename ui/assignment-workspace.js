const element = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
};
const date = value => value ? new Date(value).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'Not retrieved';
const labels = { missing: 'Not retrieved', inaccessible: 'Inaccessible', not_configured: 'Not configured', stale: 'Stale cache', available: 'Cached' };

export function externalLink(url, label) {
  const link = element('a', undefined, 'external-link');
  const icon = element('img'); icon.src = '/assets/external-link.svg'; icon.alt = ''; icon.width = icon.height = 14;
  link.append(icon);
  link.href = url;
  link.title = label;
  link.setAttribute('aria-label', `${label} (opens in a new tab)`);
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

function sourceTitle(tag, source, demo, label) {
  const heading = element(tag, source.title, 'source-title');
  if (!demo) heading.append(externalLink(source.url, label));
  return heading;
}

export function renderSourcePreview(target, sources, demo) {
  const cards = sources.map(source => {
    const card = element('article', undefined, 'assignment-card');
    const excerpt = source.excerpt.length > 420 ? `${source.excerpt.slice(0, 420).trimEnd()}…` : source.excerpt;
    card.append(sourceTitle('h3', source, demo, `Open ${source.title} in Brightspace`),
      element('p', `${source.courseName} · ${source.stale ? 'Stale cache' : 'Cached'}`, 'source-meta'),
      element('p', excerpt, 'assignment-text'));
    return card;
  });
  target.querySelector('.assignment-grid').replaceChildren(...cards);
  target.hidden = !cards.length;
}

function rubricTable(rows, title) {
  const table = element('table', undefined, 'rubric-table');
  table.setAttribute('aria-label', title);
  const header = table.createTHead().insertRow();
  for (const label of ['Criterion', 'Points', 'Requirement']) {
    const cell = element('th', label); cell.scope = 'col'; header.append(cell);
  }
  const body = table.createTBody();
  for (const { criterion, points, description } of rows) {
    const row = body.insertRow();
    const heading = element('th', criterion); heading.scope = 'row'; row.append(heading);
    row.insertCell().textContent = points ?? '—';
    row.insertCell().textContent = description || '—';
  }
  return table;
}

export function renderAssignmentWorkspace(target, workspace, demo, choose) {
  target.replaceChildren();
  target.hidden = !workspace;
  if (!workspace) return;
  const shortPrompt = !!workspace.question || ['choose', 'missing'].includes(workspace.status);
  target.classList.toggle('centered-output', shortPrompt || workspace.status === 'resolved');
  target.classList.toggle('centered-message', shortPrompt);
  const heading = element('h2', workspace.kind === 'task' ? (workspace.choices?.length ? 'Which assignment?' : workspace.question || workspace.title) :
    workspace.status === 'resolved' ? workspace.title : workspace.status === 'choose' ? 'Which assignment?' : 'Assignment not found');
  heading.id = 'assignment-heading';
  heading.tabIndex = -1;
  if (workspace.kind === 'task' && workspace.question && !workspace.choices?.length) heading.className = 'clarifying-message';
  target.append(heading);
  if (workspace.kind === 'task') {
    if (workspace.choices?.length) appendChoices(target, workspace.choices, choose);
    else if (!workspace.question || workspace.sections.length || workspace.research?.length) renderTask(target, workspace, demo);
    return;
  }
  if (workspace.status !== 'resolved') {
    target.append(element('p', workspace.status === 'choose' ? 'Choose the assignment you want to work on.' : 'No matching assignment in the accessible cache. Try another course or refresh after collection finishes.'));
    if (workspace.choices.length) appendChoices(target, workspace.choices, choose);
    return;
  }
  target.append(element('p', workspace.courseName, 'source-meta'));
  const overview = element('section', undefined, 'assignment-overview');
  overview.append(sourceTitle('h3', { ...workspace, title: workspace.intent === 'submit' ? 'Submission check' : 'Overview' }, demo, 'Open submission dropbox in Brightspace'));
  const facts = element('dl');
  const summary = [['Due', date(workspace.dueDate)], ['Submission status', workspace.submissionStatus],
    ...[['Opens', workspace.startDate], ['Closes', workspace.endDate]].filter(([, value]) => value).map(([label, value]) => [label, date(value)])];
  for (const [label, value] of summary) {
    const item = element('div'); item.append(element('dt', label), element('dd', value)); facts.append(item);
  }
  overview.append(facts, element('p', `${workspace.stale ? 'Stale cache' : 'Cached'} · ${date(workspace.lastSuccess)}`, 'source-meta'));
  target.append(overview);
  const grid = element('div', undefined, 'assignment-grid');
  for (const record of [...workspace.records, ...workspace.supporting]) {
    const card = element('article', undefined, 'assignment-card');
    card.dataset.category = record.category;
    card.append(sourceTitle('h3', record, demo, `Open ${record.title} in Brightspace`));
    if (record.rows?.length) card.append(rubricTable(record.rows, record.title));
    else if (record.text) {
      const details = element('details');
      details.open = record.category === 'instructions';
      details.append(element('summary', 'Read source'), element('p', record.text, 'assignment-text'));
      card.append(details);
    } else card.append(element('p', record.status === 'available' ? 'No text in the cached response.' : labels[record.status]));
    if (record.lastSuccess || record.reason) card.append(element('p', [record.reason, record.lastSuccess && `${labels[record.status]} · ${date(record.lastSuccess)}`].filter(Boolean).join(' · '), 'source-meta'));
    grid.append(card);
  }
  target.append(grid);
}

function appendChoices(target, choices, choose) {
  const list = element('div', undefined, 'assignment-choices');
  for (const choice of choices) {
    const button = element('button', choice.title, 'course-item');
    button.append(element('small', choice.courseName));
    button.type = 'button';
    button.addEventListener('click', () => choose(choice));
    list.append(button);
  }
  target.append(list);
}

function renderTask(target, workspace, demo) {
  if (workspace.research?.length) {
    const live = element('div', undefined, 'research-status');
    live.append(element('p', `Brightspace source checks · ${workspace.research.length} connector operations`, 'retrieval-note'));
    for (const item of workspace.research) live.append(element('p', `${item.section}: ${item.outcome}${item.message ? ` · ${item.message}` : ''}`, 'source-meta'));
    target.append(live);
  }
  if (workspace.catalogueCount < workspace.total) target.append(element('p',
    `Considered ${workspace.catalogueCount} of ${workspace.total} cached records. Narrow the course or describe the missing topic if needed.`, 'retrieval-note'));
  for (const section of workspace.sections) {
    const group = element('section', undefined, 'task-section');
    group.append(element('h3', section.title), element('p', section.purpose, 'retrieval-note'));
    const grid = element('div', undefined, 'assignment-grid');
    for (const source of section.sources) {
      const card = element('article', undefined, 'assignment-card');
      card.dataset.category = source.category;
      const citation = workspace.context.sourceIds.indexOf(source.id) + 1;
      if (citation && !target.querySelector(`#answer-source-${citation}`)) {
        card.id = `answer-source-${citation}`;
        card.tabIndex = -1;
      }
      card.append(sourceTitle('h4', source, demo, `Open ${source.title} in Brightspace`), element('p', `${source.courseName} · ${labels[source.status] || 'Cached'}`, 'source-meta'));
      if (source.dueDate) card.append(element('p', `Due ${date(source.dueDate)}`));
      const details = element('details');
      details.open = section.sources.length <= 3;
      details.append(element('summary', 'Read source'), element('p', source.text, 'assignment-text'));
      card.append(details, element('p', `${source.stale ? 'Stale cache' : labels[source.status] || 'Cached'} · Last retrieved ${date(source.lastSuccess)}`, 'source-meta'));
      grid.append(card);
    }
    group.append(grid);
    target.append(group);
  }
}
