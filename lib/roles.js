// Who can do what. An Admin can do everything; what the other roles can do is chosen on the Roles & Permissions page.

export const ROLES = { admin: 'Admin', manager: 'Manager', developer: 'Developer', tester: 'Tester', member: 'Member' };
export const LIMITED = ['manager', 'developer', 'tester', 'member'];

/** What each limited role is for, and its icon. Its colour is in style.css, under .role-…. */
export const ROLE_ABOUT = {
  manager: { icon: 'briefcase', text: 'Manages teams, releases and access' },
  developer: { icon: 'code', text: 'Uploads and manages app builds' },
  tester: { icon: 'phone', text: 'Installs and tests app builds' },
  member: { icon: 'user', text: 'Installs builds shared with their team' },
};

// `on` lists the roles that have a permission until an admin changes it.
const STAFF = ['manager', 'developer'];
export const GROUPS = [
  {
    name: 'Build Visibility', about: 'What each role can see.', icon: 'eye',
    permissions: [
      { key: 'all', name: 'View all builds', about: 'When off, they see only builds shared with them.', on: STAFF },
      { key: 'details', name: 'View app details & release notes', about: 'File size, supported devices and what’s new.', on: LIMITED },
      { key: 'qr', name: 'View sharing link & QR code', about: 'Copy the link, or scan the code to install.', on: LIMITED },
      { key: 'tickets', name: 'View linked Basecamp tickets', about: 'Buttons that open a build’s tickets.', on: [...STAFF, 'tester'] },
      { key: 'versions', name: 'View previous versions', about: 'The version history of an app.', on: STAFF },
      { key: 'feedback', name: 'View tester feedback', about: 'Ratings and comments from testers.', on: STAFF },
      { key: 'stats', name: 'View download counts', about: 'How often a build was downloaded and opened.', on: STAFF },
    ],
  },
  {
    name: 'Build Management', about: 'What each role can do with builds.', icon: 'settings',
    permissions: [
      { key: 'upload', name: 'Upload new builds', about: 'Add builds, with their notes, expiry and password.', on: STAFF },
      { key: 'edit', name: 'Edit build details', about: 'Labels, tickets and password of existing builds. Also opens locked builds.', on: STAFF },
      { key: 'delete', name: 'Delete builds', about: 'Remove builds and their links for good.', on: [] },
      { key: 'expiry', name: 'Manage build expiry', about: 'Change when a link ends. Also opens expired builds.', on: STAFF },
      { key: 'notes', name: 'Manage release notes', about: 'Change the notes of existing builds.', on: STAFF },
    ],
  },
  {
    name: 'Team Management', about: 'Manage teams and who is in them.', icon: 'users',
    permissions: [
      { key: 'viewTeams', name: 'View teams', about: 'Team names and their email addresses.', on: ['manager'] },
      { key: 'editTeams', name: 'Create and edit teams', about: 'Add, rename and delete teams.', on: ['manager'] },
      { key: 'members', name: 'Manage team members', about: 'Add, correct and delete email addresses.', on: ['manager'] },
      { key: 'send', name: 'Send builds to teams', about: 'Choose which teams get a build.', on: STAFF },
    ],
  },
  {
    name: 'Administration', about: 'Administrative access and configuration.', icon: 'shield',
    permissions: [
      { key: 'people', name: 'Manage users and roles', about: 'Change roles and block people. Only an Admin can add or change an Admin.', on: ['manager'] },
      { key: 'settings', name: 'Configure platform settings', about: 'Whether visitors’ links are emailed to every team.', on: [] },
      { key: 'activity', name: 'View download activity', about: 'Who downloaded a build, on which device and where.', on: ['manager'] },
      { key: 'notices', name: 'View upload notifications', about: 'Visitors’ uploads in the bell. Needs View all builds.', on: STAFF },
    ],
  },
];
export const PERMISSIONS = GROUPS.flatMap((group) => group.permissions);

/** The team permissions that can't be used without seeing the teams. */
const SEES_TEAMS = ['viewTeams', 'editTeams', 'members'];
export const seesTeams = (who) => SEES_TEAMS.some(who.can);
export const opensTeams = (who) => seesTeams(who) || who.can('settings');
/** Whether they're told about visitors' uploads. Builds shared with their teams reach everyone who has an account. */
export const getsNotices = (who) => who.can('notices') && who.can('all');
export const hasBell = (who) => Boolean(who.email) || getsNotices(who);
/** The page someone gets instead of the public homepage, and in their menu. It depends on what they may do. */
export const startOf = (who) =>
  who.can('upload')
    ? { path: '/admin/upload', icon: 'upload', name: 'Upload Build' }
    : who.role === 'member'
      ? { path: '/admin/how-to-install', icon: 'phone', name: 'How to Install' }
      : { path: '/admin/how-to-test', icon: 'phone', name: 'How to Test' };
/** Whether any part of an existing build's settings is theirs to change. */
export const changesBuilds = (who) => ['edit', 'expiry', 'notes', 'send'].some(who.can);
