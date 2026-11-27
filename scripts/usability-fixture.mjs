export const courses = {
  computing: ['101', 'CISC 121 · Introduction to Computing'],
  psychology: ['102', 'PSYC 100 · Principles of Psychology'],
  signals: ['103', 'ELEC 425 · Signals and Systems'],
};

export function seedInventory(store) {
  const courseRows = Object.values(courses).map(([Id, Name]) => ({
    OrgUnit: { Id, Name }, Access: { CanAccess: true, IsActive: true },
  }));
  const row = (category, course, data, key = `${course}:${category}`) => ({
    key, category, course, data, outcome: 'available',
  });
  const assignment = (Id, Name, Text, extra = {}) => ({ Id, Name, Instructions: { Text }, ...extra });
  const topic = (TopicId, Title, Text) => ({ TopicId, Title, Description: { Text } });
  const due = '2027-03-12T23:59:00-05:00';
  const rubric = ['Design and calculations', 'Validation', 'Presentation'].map((Name, i) => ({
    Name, Points: [40, 40, 20][i], Description: { Text: [
      'Justify the filter parameters and show the calculations.',
      'Provide labeled magnitude and phase plots and discuss the results.',
      'Use a readable PDF report with reproducible MATLAB code.',
    ][i] },
  }));
  store.commit({ Identifier: 'fictional-usability-student' }, 'https://onq.queensu.ca', [
    row('enrollments', null, courseRows),
    row('assignments', '101', [assignment(201, 'Assignment 3 · Recursion', 'Implement recursive Python functions. Submit a Python file and a short explanation. Test the base case and a larger input.')]),
    row('content', '101', [topic(310, 'Recursion and base cases', 'A base case returns without making a recursive call. Each recursive step reduces the problem toward the base case. For factorial, 0! = 1 and n! = n × (n − 1)! for positive integers. Recursion uses one stack frame per active call.')]),
    row('syllabus_source', '101', { title: 'CISC 121 grading and course policies', text: 'Assignments count for 30%, labs 20%, and the final exam 50%. Office hours are Tuesday 2–4 pm. The date of the final exam is not listed here.' }),
    row('assignments', '102', [assignment(203, 'Assignment 2 · Memory journal', 'Reflect on two retrieval-practice attempts and compare them with rereading.', { DueDate: due })]),
    row('content', '102', [topic(320, 'Memory, retrieval practice and spacing', 'Retrieval practice requires recalling information from memory before looking at notes. Rereading presents the information again. Spaced practice separates retrieval attempts over time. Feedback after recall helps correct errors. Practice examples are not official exam questions.')]),
    row('content', '103', [topic(330, 'Frequency response reference', 'Plot magnitude and phase to describe frequency response. Express the cutoff as a fraction of Nyquist using Wn = 2 × cutoff / sampling rate. Nyquist frequency is half the sampling rate. A valid cutoff is strictly between zero and Nyquist.')]),
    row('assignments', '103', [assignment(202, 'Assignment 2 · Filter design', 'Design a low-pass filter. Submit a PDF report with calculations, frequency-response plots and MATLAB code. Include both magnitude and phase.', {
      DueDate: due, Attachments: [{ FileId: 7, FileName: 'Filter specifications.pdf' }],
    })]),
    row('rubrics', '103', [{ Name: 'Filter design rubric', Criteria: rubric }], '/d2l/api/le/1.93/103/rubrics/?objectType=Dropbox&objectId=202'),
    row('assignment_file', '103', { text: 'The required cutoff is 1 kHz and the required sampling rate is 10 kHz. Include magnitude and phase responses.' }, '/d2l/api/le/1.93/103/dropbox/folders/202/attachments/7'),
    row('own_submissions', '103', [], '/d2l/api/le/1.93/103/dropbox/folders/202/submissions/mysubmissions/'),
  ], {});
}
