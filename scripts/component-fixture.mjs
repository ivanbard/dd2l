import { demoInventory } from '../src/ui-demo.mjs';
import { taskCatalogue } from '../src/task-workspace.mjs';

const catalogue = taskCatalogue(demoInventory());
const source = category => {
  const record = catalogue.find(record => record.course === '103' && record.category === category);
  if (!record) throw new Error(`Missing component fixture: 103/${category}`);
  return { id: record.id, title: record.title, text: record.text, courseName: record.courseName };
};
const instructions = source('instructions');
const rubric = source('rubric');
const clarification = source('announcements');

export const fixtures = {
  sources: [instructions, rubric, clarification],
  planner: {
    title: 'Finish the filter design report', goal: 'Help me finish the filter design report and check it against the rubric.',
    sections: [
      { id: 'requirements', type: 'checklist', title: 'Requirements', items: [
        { id: 'calculations', text: 'Justify the filter parameters and show calculations.', sourceId: rubric.id },
        { id: 'plots', text: 'Include both magnitude and phase plots in the report.', sourceId: clarification.id },
        { id: 'code', text: 'Include calculations, frequency response plots and MATLAB code in the PDF report.', sourceId: instructions.id },
      ] },
      { id: 'schedule', type: 'schedule', title: 'Work date', date: '2026-11-11' },
      { id: 'rubric', type: 'rubric', title: 'Rubric', rows: [
        { criterion: 'Design and calculations', points: 40, description: 'Justify parameters and show calculations.', sourceId: rubric.id },
        { criterion: 'Validation', points: 40, description: 'Label plots and discuss results.', sourceId: rubric.id },
        { criterion: 'Presentation', points: 20, description: 'Use a readable report with reproducible code.', sourceId: rubric.id },
      ] },
      { id: 'notes', type: 'notes', title: 'Draft notes', placeholder: 'What needs another pass?' },
    ],
  },
};
