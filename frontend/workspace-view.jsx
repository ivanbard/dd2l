import React from 'react';
import { MantineProvider, createTheme, Button, Checkbox, Progress, Tabs, Textarea, Table, Radio, Stack, Group, Text, Title, Alert } from '@mantine/core';
import { DatePickerInput } from '@mantine/dates';
import { WorkspaceProse } from './workspace-prose.jsx';
import { DraftEditor } from './draft-editor.jsx';
import sourceIcon from '../ui/assets/file-text.svg';
import helpIcon from '../ui/assets/circle-help.svg';
import '@mantine/core/styles.css';
import '@mantine/dates/styles.css';
import './workspace.css';

const theme = createTheme({ primaryColor: 'teal', fontFamily: 'var(--app-font-sans)',
  headings: { fontFamily: 'var(--app-font-heading)', fontWeight: '600' }, defaultRadius: 'sm', respectReducedMotion: true });
export function WorkspaceView({ plan, state, action, source, sources = [], saveStatus = '', exportDraft }) {
  const value = (id, next) => action({ type: 'value', id, value: next });
  const cite = (id, key = id) => {
    const record = sources.find(item => item.id === id);
    const title = record ? `Read source: ${record.title}${record.stale ? ' (stale cache)' : ''}` : 'Read source';
    return <button key={key} className="source-cite" type="button" onClick={() => source(id)} aria-label={title} title={title}><img src={sourceIcon} width="14" height="14" alt="" /></button>;
  };
  const ids = new Set(sources.map(record => record.id));
  const prose = text => <WorkspaceProse text={text} ids={ids} cite={cite} />;
  const tabbed = !plan.layout || plan.layout === 'tabs';
  const separate = plan.sections.some(section => ['checklist', 'rubric', 'schedule'].includes(section.type));
  const content = section => <section className="workspace-section" aria-labelledby={`section-${section.id}`} key={section.id}>
    <Title order={2} id={`section-${section.id}`} size="h4" mb="xs" className={tabbed ? 'sr-only' : undefined}>{section.title}</Title>
    {section.type === 'reading' && <Stack gap={4}>{prose(section.text)}<Group gap={4}>{section.sourceIds.filter(id => !section.text.includes(id)).map(id => cite(id))}</Group></Stack>}
    {section.type === 'checklist' && <Stack gap={6}>
      <Text size="sm" c="dimmed" role="status">{section.items.filter(item => state.values[item.id]).length} of {section.items.length} complete</Text>
      <Progress size="xs" value={section.items.filter(item => state.values[item.id]).length / section.items.length * 100} aria-label={`${section.title} progress`} />
      {section.items.map(item => <div className="requirement-row" key={item.id}><Checkbox size="sm" name={item.id} label={item.text} checked={state.values[item.id]}
        onChange={event => value(item.id, event.currentTarget.checked)} />{cite(item.sourceId)}</div>)}
    </Stack>}
    {section.type === 'schedule' && <Stack gap="xs"><DatePickerInput label="Planned work date" placeholder="Choose a date" name={section.id}
      value={state.values[section.id] || null} onChange={date => value(section.id, date || '')} clearable valueFormat="YYYY-MM-DD" />
      <details className="schedule-help"><summary title="This date does not change your assignment deadline.">
        Personal plan <img src={helpIcon} alt="" /></summary><p>This date does not change your assignment deadline.</p></details></Stack>}
    {section.type === 'notes' && <Textarea aria-label={section.title} name={section.id} placeholder={section.placeholder} minRows={4} autosize maxLength={4000}
      value={state.values[section.id]} onChange={event => value(section.id, event.currentTarget.value)} />}
    {section.type === 'rubric' && <Table className="workspace-rubric" aria-labelledby={`section-${section.id}`} verticalSpacing="xs" horizontalSpacing="xs">
      <Table.Thead><Table.Tr><Table.Th scope="col">Criterion</Table.Th><Table.Th scope="col">Points</Table.Th><Table.Th scope="col">Requirement</Table.Th></Table.Tr></Table.Thead>
      <Table.Tbody>{section.rows.map((row, index) => <Table.Tr key={index}><Table.Th scope="row">{row.criterion}</Table.Th><Table.Td>{row.points}</Table.Td>
        <Table.Td>{row.description} {cite(row.sourceId)}</Table.Td></Table.Tr>)}</Table.Tbody></Table>}
    {section.type === 'practice' && <Stack gap="md">{!/^generated practice\b/i.test(section.title) && <Text size="sm" c="dimmed">Generated practice</Text>}
      {section.questions.map(question => <Stack key={question.id} gap="xs">
        <div className="practice-question"><span id={`question-${question.id}`}>{question.prompt}</span> {cite(question.sourceId)}</div>
        <Radio.Group name={question.id} aria-labelledby={`question-${question.id}`}
        value={state.values[question.id] === null ? '' : String(state.values[question.id])} onChange={answer => value(question.id, Number(answer))}>
        <Stack gap="sm" mt="sm">{question.choices.map((choice, index) => <Radio key={index} value={String(index)} label={choice} />)}</Stack></Radio.Group>
        <Group><Button size="compact-sm" disabled={state.values[question.id] === null} onClick={() => action({ type: 'reveal', id: question.id })}>Check answer</Button></Group>
        {state.revealed[question.id] && <Alert role="status" color={state.values[question.id] === question.answer ? 'teal' : 'yellow'}>
          <strong>{state.values[question.id] === question.answer ? 'Correct.' : 'Try again.'}</strong> {prose(question.explanation)}</Alert>}
      </Stack>)}
    </Stack>}
  </section>;
  return <MantineProvider theme={theme} forceColorScheme="dark"><Stack gap="md">
    {plan.answer && prose(plan.answer)}
    <div className="working-layout" data-layout={plan.layout || 'tabs'}><div className="workspace-sections">
      {tabbed ? <Tabs value={state.active} onChange={id => action({ type: 'tab', id })} keepMounted>
        <Tabs.List aria-label="Workspace sections">{plan.sections.map(section => <Tabs.Tab key={section.id} value={section.id}>{section.title}</Tabs.Tab>)}</Tabs.List>
        {plan.sections.map(section => <Tabs.Panel key={section.id} value={section.id} pt="sm">{content(section)}</Tabs.Panel>)}
      </Tabs> : <Stack gap="md">{plan.sections.map(content)}</Stack>}
    </div>
    <DraftEditor state={state} action={action} saveStatus={saveStatus} exportDraft={exportDraft} open={separate || !!state.draft} />
    </div>
  </Stack></MantineProvider>;
}
