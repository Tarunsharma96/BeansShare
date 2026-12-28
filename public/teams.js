// The Tester Teams page: naming teams, adding people from a .csv file, and removing several at once.
import { decode, findAddresses } from './addresses.js';

const MAX_SHOWN = 3; // skipped rows

/** What to tell the admin about a file, and the addresses to add. */
async function read(file, already, max) {
  if (!/\.(csv|tsv|txt)$/i.test(file.name)) return { problem: 'Choose a .csv file. In Excel or Google Sheets, save or download your sheet as CSV first.' };
  if (file.size > 1024 * 1024) return { problem: 'This file is too large for a list of addresses.' };
  const { found, skipped } = findAddresses(decode(await file.arrayBuffer()));
  const people = found.filter((address) => !already.includes(address));
  if (!found.length) return { problem: 'There are no email addresses in this file.' };
  if (!people.length) return { problem: 'Everyone in this file is already in the team.' };
  if (people.length > max) return { problem: `This file has ${people.length} new addresses. Your teams can have up to ${max} people in total.` };
  const notes = [];
  if (found.length > people.length) notes.push(`${found.length - people.length} already in the team.`);
  if (skipped.length) {
    const rows = skipped.slice(0, MAX_SHOWN).map((row) => `“${row.slice(0, 60)}”`).join(', ');
    notes.push(`${skipped.length} ${skipped.length === 1 ? 'row' : 'rows'} skipped, without a complete address: ${rows}${skipped.length > MAX_SHOWN ? ' and more' : ''}.`);
  }
  return { people, note: notes.join(' ') };
}

// Counts the letters of a name, and offers to save it once it's changed.
for (const input of document.querySelectorAll('.teams [name=name]')) {
  const field = input.closest('.field');
  const show = () => {
    field.querySelector('.length span').textContent = input.value.length;
    if (input.dataset.saved) field.querySelector('button').hidden = input.value.trim() === input.dataset.saved;
  };
  input.addEventListener('input', show);
  show();
}

// The addresses found are shown first, and saved by the form they're put in.
for (const input of document.querySelectorAll('[data-import]')) {
  const card = input.closest('section');
  const form = document.getElementById(input.dataset.import);
  const error = card.querySelector('.import-error');

  input.addEventListener('change', async () => {
    const [file] = input.files;
    if (!file) return;
    const already = [...card.querySelectorAll('.addresses span')].map((span) => span.textContent);
    const { problem, people, note } = await read(file, already, Number(input.dataset.max)).catch(() => ({ problem: 'This file couldn’t be read. Try again.' }));
    input.value = ''; // so the same file can be chosen again
    error.hidden = !problem;
    error.querySelector('span').textContent = problem ?? '';
    form.hidden = Boolean(problem);
    if (problem) return;
    form.querySelector('strong').textContent = `${people.length} new ${people.length === 1 ? 'person' : 'people'} in ${file.name}`;
    form.querySelector('.import-note').textContent = note;
    form.elements.emails.value = people.join('\n');
    form.querySelector('.primary').focus();
  });
  form.querySelector('[type=button]').addEventListener('click', () => {
    form.hidden = true;
    form.reset();
  });
}

const MAX_NAMED = 5; // in the question before deleting

for (const form of document.querySelectorAll('.select')) {
  const all = form.querySelector('[data-all]');
  const button = form.querySelector('button');
  const boxes = [...form.elements].filter((box) => box.name === 'address'); // in the list, linked by their form attribute
  const show = () => {
    const picked = boxes.filter((box) => box.checked);
    all.checked = picked.length === boxes.length;
    all.indeterminate = picked.length > 0 && !all.checked;
    form.querySelector('strong').textContent = picked.length ? `${picked.length} selected` : '';
    button.disabled = !picked.length;
    button.querySelector('span').textContent = picked.length > 1 ? ' members' : ' member';
    const names = picked.slice(0, MAX_NAMED).map((box) => `• ${box.value}`);
    if (picked.length > MAX_NAMED) names.push(`and ${picked.length - MAX_NAMED} more`);
    button.dataset.confirm = `Delete ${picked.length === 1 ? 'this member' : `these ${picked.length} members`} from ${form.dataset.team}?\n\n${names.join('\n')}`;
  };
  all.addEventListener('change', () => {
    for (const box of boxes) box.checked = all.checked;
    show();
  });
  for (const box of boxes) box.addEventListener('change', show);
  show();
}
