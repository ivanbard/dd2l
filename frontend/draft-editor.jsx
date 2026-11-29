import React, { useRef, useState } from 'react';
import { Accordion, Button, Group, Stack, Text, Textarea } from '@mantine/core';
import { WorkspaceProse } from './workspace-prose.jsx';

export function DraftEditor({ state, action, saveStatus, exportDraft, open }) {
  const input = useRef(null);
  const [preview, showPreview] = useState(false);
  const draft = state.draft;
  const plain = draft.replace(/(\*\*|\+\+|==)([^\n]+?)\1/g, '$2');
  const words = [...new Intl.Segmenter(undefined, { granularity: 'word' }).segment(plain)].filter(token => token.isWordLike).length;
  function format(marker) {
    const field = input.current;
    const { selectionStart: start, selectionEnd: end } = field;
    const selection = draft.slice(start, end);
    if (/\r|\n/.test(selection)) {
      const value = [draft.slice(0, start), selection.split('\n').map(line => line.trim() ? `${marker}${line}${marker}` : line).join('\n'), draft.slice(end)].join('');
      if (value.length <= 16000) action({ type: 'draft', value });
      field.focus();
      return;
    }
    const wrapped = start >= marker.length && draft.slice(start - marker.length, start) === marker && draft.startsWith(marker, end);
    const value = wrapped ? `${draft.slice(0, start - marker.length)}${selection}${draft.slice(end + marker.length)}` :
      `${draft.slice(0, start)}${marker}${selection}${marker}${draft.slice(end)}`;
    if (value.length > 16000) return;
    action({ type: 'draft', value });
    const offset = wrapped ? -marker.length : marker.length;
    requestAnimationFrame(() => { field.focus(); field.setSelectionRange(start + offset, end + offset); });
  }
  return <details className="draft-editor" open={open || undefined}>
    <summary>Your draft</summary>
    <Group gap={4} className="draft-toolbar" aria-label="Draft formatting">
      <Button size="compact-sm" variant="subtle" aria-label="Bold selection" disabled={preview} onClick={() => format('**')}><b>B</b></Button>
      <Button size="compact-sm" variant="subtle" aria-label="Underline selection" disabled={preview} onClick={() => format('++')}><u>U</u></Button>
      <Button size="compact-sm" variant="subtle" aria-label="Highlight selection" disabled={preview} onClick={() => format('==')}><mark>H</mark></Button>
      <Button size="compact-sm" variant="subtle" aria-pressed={preview} onClick={() => showPreview(!preview)}>{preview ? 'Edit' : 'Preview'}</Button>
    </Group>
    {preview ? <div className="draft-preview" aria-label="Draft preview"><WorkspaceProse text={draft} /></div> :
      <Textarea ref={input} aria-label="Assignment draft" name="assignment-draft" minRows={8} autosize maxRows={35} maxLength={16000} value={draft}
        onChange={event => action({ type: 'draft', value: event.currentTarget.value })} />}
    <Group mt="xs" justify="space-between" gap="xs"><Text size="xs" c="dimmed">{words.toLocaleString()} {words === 1 ? 'word' : 'words'} · {plain.length.toLocaleString()} characters</Text>
      <Text size="xs" role="status">{saveStatus}</Text><Button variant="subtle" size="compact-xs" onClick={exportDraft}>Export draft</Button></Group>
    {!!state.archivedNotes?.length && <Accordion mt="xs"><Accordion.Item value="saved-notes"><Accordion.Control>Notes from earlier layouts</Accordion.Control>
      <Accordion.Panel><Stack>{state.archivedNotes.map((note, index) => <div key={index}><Text fw={600} size="sm">{note.title}</Text><Text className="coursework-text" size="sm">{note.text}</Text></div>)}</Stack></Accordion.Panel>
    </Accordion.Item></Accordion>}
  </details>;
}
