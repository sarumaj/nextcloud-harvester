# Harvester: user's guide

What a person does with Harvester: jobs and their sources, the recipes of websites and the
recorder that makes them, and what a run does. Installing and the admin's settings are in the
[administrator's guide](admin.md), the code and the tests in the [developer's guide](developer.md).

## Jobs

- **Jobs:** a source and its settings, a folder, a cron schedule in your time zone (a new job
  takes the browser's, an edited one keeps its own; `0 6 * * *` is 06:00 there in summer and
  winter; jobs from before time zones keep UTC), tags and an account.
  *Harvester* in Nextcloud's top menu lists your jobs, runs one now and edits them; a job asked
  to run waits as **Queued** for its site or a free runner, a disabled one is marked *off*, and
  a button the app refuses (Stop as the run ends) says why beside the job. The form explains the
  schedule in words as it is typed, with its next runs, and shows sizes in KB, MB or GB of 1000,
  as the progress log and the size limits count them. The account's fields are part of the form,
  a new job's too: *Save* stores the job and what was typed into them (an empty field keeps what
  is stored), and *Save account* stores the account alone. Fields with usual values (the
  schedule, file names, formats, patterns, sizes, files per run) offer them all as buttons below
  the field, which takes other values too; options with a fixed set of values are lists. The
  form shows a source's essentials (a website's recipe, file name, file types and files per run;
  another source's address, its file names and what it takes), and folds the other options into
  groups: **Browser and connection**, **Files and sizes**, **Repeated runs** and a mail job's
  **Linked files**. A group opens by itself when one of its options differs from its default,
  and says how many do (*(2 changed)*); an option's group is its `group` in `GET /api/sources`
  (empty: an essential). Save and the form's other buttons stay at the window's foot; Save says
  *Saving…* until the app answers. A required field's name has a red `*`, and a field's help is
  its description for screen readers. The page says *Loading…* until the app answered. Below
  the jobs, a **progress log** of what the runs do (searching where, each file downloaded, saved
  or found already there, naming where: the files, the library, a vault or Immich with its album
  and tags; how many listed files are known already, errors, the outcome, which
  counts the known files too: *0 downloaded, 37 known*), live while one runs, of all jobs or of
  one; a new run clears its job's last message. A job's last 500 lines are kept, and the first 30
  of the run in progress too: a long first run keeps where it looked and what it found. The
  list comes without the jobs' options (`GET /api/jobs?brief=1`, each job's own address instead;
  without `brief` each job has them, for other clients), and a job's form asks for its own
  (`GET /api/jobs/<id>`); the log's lines stay when the list is drawn again, and only newer ones
  are asked for. On a phone (narrower than 700 pixels) each job is a card, its columns one
  below the other with their names and its buttons on a line of their own, and the log's text
  goes below its time.
  A screen reader hears the log's errors and outcomes as they come, not each line, and a test's
  outcome in the recorder; an error is announced as it shows, and a refused Save marks the field
  it names (and opens its group).
  An error that is a fault of Harvester's rather than of a site, an account or a setting (a
  programming error such as *IndexError*, *KeyError* or *TypeError*) says its kind and where in
  the code it happened, and in a listing which level, page, address and elements it was reading:
  *level 2 on https://… (div.card), page 1: IndexError in walk.py:198 (take): list index out of
  range*. The log, the job's last message, the recipe's test and the recorder say the same, and
  the app's log (`docker logs`, or Nextcloud's) has the whole traceback: report it with that
  line.
- **Browse** (`gallery`, `media`, `feed`, `releases`): the button below the form's address
  opens the recorder's browser alone (`/ws/record?browse=1&url=<the field's address>`): at the
  field's address if it has one, with the form's browser options (HTTP/1.1, the proxy, the
  disguise, cookie banners), nothing recorded and no picks. **Use this address** takes the page
  it shows into the field and goes back to the form; *Cancel* leaves the field as it was. It
  takes one of the browsers, as the recorder does, and closes when its view is left.
- **Try the address** (every source but `site`, whose recorder has *Test the recipe*; *Try the
  mailbox*, *Try the remote*): lists once what the job as the form holds it would fetch, before
  it is saved, nothing downloaded or marked (`POST /api/try`, `tryout.py`, checked as Save
  checks the form). It shows one line (*found 12 files, 10 would be fetched this run, 2 in later
  runs (Files per run: 10), 3 already in the job's history, 1 skipped: not of the job's file
  types, 4 left out by the job's patterns*), the first 20 files with the path and tags a run
  gives them (*named when downloaded* where the name comes with the file, a problem such as a
  file name that cannot be made), and what the listing said: a mailbox's messages with what
  each gives, an entry yt-dlp skipped. The account's fields as typed are used, the saved job's
  for those left empty; the history is the saved job's (a new job has none). The file types are
  judged by the name's extension and the sizes where the listing tells them (a release's or a
  remote's file, yt-dlp's size): the download's checks still decide. A mailbox's folder is
  checked first: one it does not have fails the try with the mailbox's folders, the closest
  first, as buttons that take one into *Folder*. A failure says why, with a
  hint where one is known (the account, an address that is not allowed or that the DNS servers
  block, a site gallery-dl or yt-dlp does not know, a page that is no feed). A try takes a
  runner's place as a run does (it waits up to 15 seconds for one and for the job's site), goes
  through the guard, the proxy and the DNS servers as a run, one of a person's at a time, for 60
  seconds at most: what it found by then is shown, cut there. The account's values are never
  logged nor sent back.
- **On-demand jobs** (`ex_app/lib/harvester/ondemand.py`): a job of a source with an address
  (`site`: its recipe's listing; `feed`, `media`, `gallery`: their page or feed) may be **On
  demand**: no schedule (it is never due; the list says *On demand*), and it runs when you send it
  an address.
  *Fetch a URL…* beside the job asks for one (`POST /api/jobs/<id>/fetch` with `{"url": ...}`);
  the run fetches that address in place of the job's own, for that run alone, with everything
  else the job's (folder, file names, tags, account, files per run, the home connection). The
  job's own address may stay empty (each fetch brings one; *Run now* then is not offered). The
  address is checked first as the source checks its own (http(s), not a local or private host);
  a job with an account and an address of its own fetches only that site's addresses (the same
  host, with or without `www.`, or a subdomain), since its user name and password are for that
  site. `mail`, `remote` and `releases` have no address a page could send: no on-demand jobs.
  A mail job may send its links that give a web page to one (*Pages to the on-demand job*).
  The addresses wait in the database (a restart loses none), one after another per job, each
  once (sent again while it waits, it keeps its place); a job's next address goes back to the
  queue's end, behind other jobs. The job's row lists them, the one being fetched (*Stop* ends
  it) and the others with *Cancel* (`DELETE /api/jobs/<id>/fetch/<fetch id>`); its waiting reason
  counts them. The log names each address (*Fetching https://...*, and the outcome after it); the
  files a job fetched before are not fetched again, from any address, and the log says how many
  were skipped so, and where each one is now (*Fetched before, in your files at …*); one deleted
  in Nextcloud since, or in the trash, is fetched again, whatever *Download deleted files again*
  says. A job put back on a schedule drops the addresses still waiting.
  **One-time:** an on-demand job may be deleted after a run that went through (once the
  addresses waiting for it are fetched; not after a stop), with its account and session; its
  files stay, and a notification says what it did. One that failed is kept, to show why.
  **Send to Harvester:** below the jobs, a bookmarklet to drag to the bookmarks bar opens
  Harvester's page (`/index.php/apps/app_api/embedded/harvester/harvester?fetch=<the page>`),
  which asks which on-demand job fetches the page, or makes a new one from it: one button per
  source with an address, its form filled with the page as the job's address, *On demand* on;
  saved, it fetches the page at once. The page takes `fetch` out of its own address, so a reload
  shows the jobs.
- **Questions:** Delete, a template's Remove, Back to the jobs with an account typed and the
  job's browser's *Into the account* ask in the page (a dialog that keeps the keyboard; Escape is
  No), not in the browser's own box.
- **Notifications:** a job that needs a person, fails, or finds its site changed notifies its
  user; the same failure (or change) again on the next runs does not. A one-time job tells what
  it did as it is deleted.
- **Language:** the page and the notifications are in your language in Nextcloud (*Personal
  settings*), in German or Polish; in another language they are English. So are the schedule in
  words, why a job waits, the progress log's usual lines and a run's outcome, and the recorder's
  warnings, and the usual reasons a file fails (*… answered 404*, not of the job's file types,
  larger than its largest file, *(and 3 more)*) and a file store's configuration errors. English
  stay the other reasons a run fails (a site's or a program's errors), the log's lines from
  before this version, a site's own texts and the recipes.

## Where the files go

A job's form has a **Save to** section below its folder (`save_to`, an option of every job;
`destinations.py`) with **Tag as**: the folder's help says what the folder is for the place
chosen, the place's own fields show (the vault, the folder in it, its password; Immich's album
and your account), and the
options a place cannot use are switched off with why. A job saved before keeps saving into your
files with Nextcloud's tags, as it did.

- **Your files** (`files`, the default): the folder is one of your files, as before.
- **Harvester's private library** (`library`, `library.py`): your hidden, encrypted space in
  Harvester's own storage, not in Nextcloud at all: Files, Photos, Memories, the search, WebDAV
  and the sync clients never see it, nor does anyone else. The folder is a folder of the library
  (`/Magazines`). A run writes into it while it is locked; before you set the library up, a run
  that saves there fails with *Set up your library … first*. A file deleted in the library is
  gone for its job as one deleted in Files: with *Download deleted files again* the next run
  that finds it fetches it again. A file saved over (*Check known files for changes*) replaces
  the one before: the library keeps no versions. A run that would pass the admin's limit stops,
  and its log says so (*The library is full: …*). See [The private library](#the-private-library).

- **A Cryptomator vault's inbox** (`inbox`, `inbox.py`): the folder (in your files) becomes an
  inbox of a vault (**Vault**: the vault's folder, the one holding `vault.cryptomator`; **Folder
  in the vault**, `/` by default), as the app *Vaults for Cryptomator* defines inboxes: when you
  unlock that vault in the browser, it moves the inbox's files into the vault, encrypted in your
  browser, and deletes the plain copies. Harvester writes the inbox's marker
  (`.cryptomator-inbox.json`: the vault, the folder in it, *from* `Harvester job "<name>"`, the
  job's ID) before its first file, only into a folder of your own (not one shared with you), and
  never over another vault's marker, which stops the run with why. A marker of the same vault keeps
  what it holds but the folder in the vault, which follows the job's **Folder in the vault** when
  a file goes in: always for the job's own marker, and for one made in the vault app when the job
  names a folder (not `/`). Files the vault app moved before stay where they went. Nothing else
  goes there but the job's files, each whole (one PUT, or a chunked upload that appears only at
  its end). The folder must not be the vault's folder, in it
  or above it. Until they are moved, the files are plain files on the server. A file moved into
  the vault counts as fetched: *Download deleted files again* and *Check known files for
  changes* are off for an inbox (the form says why), and its files carry no Nextcloud tag.
- **A Cryptomator vault** (`vault`, `vaultlib.py`): the server encrypts each file into the vault
  as it reads it (vault format 8, both cipher combinations; not a vault of Cryptomator Hub), over
  WebDAV, as Cryptomator writes them. **Vault** is the vault's folder, the job's folder a folder
  inside the vault (`/Magazines`). Type the vault's password once in the form (*Unlock the
  vault*): the server unlocks the vault with it and keeps only the vault's two keys, as a
  sensitive setting of yours in Nextcloud (encrypted, as a job's account), never the password;
  deleting the job, or choosing another vault, forgets them. **The server then holds the
  vault's keys: whoever takes over the server can read the whole vault.** Use a vault of the
  job's own (or of jobs alike), not one with your other secrets. *Read each file back* (on by
  default) reads each file from the vault and compares it before it counts as saved. Nothing in
  a vault is replaced: a name taken there gives the file a numbered name (`Report (2).pdf`), and
  *Check known files for changes* is off. A file deleted in the vault (in Cryptomator, or in
  *Vaults for Cryptomator*) is fetched again with *Download deleted files again*, one moved or
  renamed in the vault is not (its encrypted file keeps its Nextcloud ID). A vault whose keys are
  not kept, or no longer open it (another vault in its place), stops the run as a refused
  account does (*Sign-in refused*): enter the password again. Its files carry no Nextcloud tag.
- **Immich** (`immich`, `immich.py`): the job's photos and videos go into your Immich account, as
  the extensions your Immich server keeps (JPEG, PNG, HEIC, RAW, MP4, MOV, …); any other file is
  skipped for good, its line in the log saying why (*Immich keeps photos and videos only*). The
  account is yours, not the job's: **Your Immich account** in the *Save to* section (shown for
  Immich) takes your server's address (empty: the one your admin set, if any) and an API key you
  make in Immich (*Account settings > API keys*) with the permissions `user.read`, `asset.upload`,
  `asset.read`, `album.read`, `album.create`, `albumAsset.create`, `tag.read`, `tag.create`,
  `tag.asset`, `userPreference.read` and `userPreference.update`. **Save and test** asks Immich
  who you are and shows the account's email; the key is kept as a sensitive setting of yours in
  Nextcloud (encrypted), never shown again (**Forget** deletes it). Every job of yours that saves
  to Immich uses it: a key Immich refuses, or none, stops the run as a refused account does
  (*Sign-in refused*); set it again. The address must be
  `https://` (plain `http://` only where your admin allows it, or for their own server), and a
  server you type must be on a public address. **Album** (optional) is the album the files go into,
  made when there is none of its name; the file's values may make it (`Magazines {year}`), and one
  naming a value a file lacks puts it in no album. Before each upload Harvester asks Immich whether
  it has the content (its SHA-1): a photo there already is not uploaded again, counts as *already
  there*, and still goes into the album and gets the tags. The file's date (`{year}`, `{month}`,
  `{day}` or `{date}` of its item, else now) is its date in Immich unless the photo carries its own
  (EXIF). Immich has no folders: the job's folder only tells its files apart. A photo deleted in
  Immich is uploaded again with *Download deleted files again*; one in Immich's trash is restored
  from it if the key also has `asset.delete`, else skipped for good (restore it in Immich). Immich
  replaces nothing, so *Check known files for changes* is off; with *Unpack ZIP files* an archive's
  photos and videos are uploaded and its other files left out, the archive itself never (*Keep the
  ZIP files* is off). A full quota or a file too large for the server fails that file with why.

  **Into the locked folder** puts the job's photos and videos into Immich's locked folder, which
  Immich shows only after your PIN (*Locked folder* in Immich), and a photo Immich has already
  (by its content) is moved there, out of its albums, if the key also has `asset.update`
  (*Already in Immich, moved into its locked folder*). Immich lets no app read the locked folder
  (an API key cannot unlock it with your PIN, and Harvester never asks for your PIN), so such a
  job has no album. With *Tag as: Immich's tags* each photo is uploaded, tagged at once and then
  locked, also when the tagging failed: **for that moment it is in your timeline**, and a device
  syncing just then may see it (or back it up). Without Immich's tags it is uploaded straight
  into the locked folder. The tags of a photo in the locked folder cannot be changed later: a job
  whose tags change keeps those it had there, and its log says so once a run (*those it had
  stay*); change them in Immich. The job knows its files by their content: a photo you delete in
  Immich, or take out of the locked folder, Harvester cannot tell apart from one still there by
  anything but whether Immich has its content, wherever it is. Photos saved before you tick it
  stay where they are.

**Tag as** (`tag_as`): **Nextcloud tags** (the default in your files; Nextcloud's tags are global:
everyone on the server sees the tags' names in their lists of tags, not your files), **Immich's
tags** (the default in Immich: yours, in Immich; `a/b` is the tag `b` inside `a`, as Immich nests
them; a `/` at a tag's ends or doubled is dropped, as Immich does), **Harvester's labels** (kept
in Harvester's database with each file, never Nextcloud's tags: the job's **Files** and the
library show them and filter by them) or **None**. A file in the
library, a vault, an inbox or Immich carries no Nextcloud tag: labels or none there (or Immich's
tags in Immich). A job's tags (and their templates, `{year}`) are the labels' names as they are the
tags'. Changing *Tag as* leaves the tags and labels its files have; a job's new tags reach its files
as before.

Immich hides tags until you turn them on (*Account Settings > Features > Tags*, off for a new
account): the tags are there, but neither the photo's details nor the sidebar show them. A run
that tags in Immich turns them on for you, once, and its log says so (*Your Immich hid tags: they
are turned on now*); a key without `userPreference.update` cannot, and the log says where to turn
them on instead.

A job's **Files** (beside it in the list, `GET /api/jobs/<id>/files`) lists the newest 1000
files it saved, with their tags or labels, and filters them by one.

**Changing where the files go.** Harvester moves no file itself. When the form changes where a
job's files go (another *Save to*, another vault, another folder), it offers **Download the files
saved before again, into the new place** (on by default): the job forgets that it fetched them
(`store.refetch`: their records and the marks of what its listing found, such as a complete pass
or a mail's messages done with; not the files refused by type or size), and its next runs
download them again into the new place as their listing finds them (*Files per run* still holds;
a file the site or mailbox no longer lists cannot come back). Off, they stay where they are and
are not fetched again; another place (not only another folder) forgets where they are, so that
*Download deleted files again* and the checks of changes concern the new place's files only (a
file's ID in the old place says nothing about the new one). The job's log says which, with the
count: *3 files saved before in /Mag in your files are downloaded again into /Mag in your library,
as the next runs find them*, or *… stay in /Mag in your files: not downloaded again into …*.

## The private library

**Library** on Harvester's page is your hidden space for any kind of file: what jobs save there,
what you upload from your computer, and what you move there from Files. Everything in it is
encrypted on the server: the contents, the names, the folders, the labels and the thumbnails.
The server's database holds only random IDs, the files' sizes rounded up to 64 KB, their times
and which job saved them.

**Setting it up.** The first time, Library asks for a password (8 characters at least; not your
Nextcloud password) and then shows your **recovery key** once: 32 letters and digits in groups of
four. Write it down or save it (*Copy*, *Save as a file*) somewhere outside this Nextcloud, tick
*I saved my recovery key* and type it again: only then is the library made. Its key pair is made
then too; a job that saves into the library waits for it (its runs fail, saying so, until then).

**Locked and unlocked.** Writing needs no password: jobs, uploads and moves from Files work while
the library is locked. Seeing it does: Library asks for the password in each browser, and the
library locks again after the minutes you choose without use (15 by default), with **Lock now**,
and whenever the app restarts. Unlocked, the key that opens your files is in the server's memory
only, for that browser, never on its disk. Five wrong passwords in a row make the next try wait a
minute.

**Using it.** Folders (**New folder**) and files as a **Grid** of tiles (pictures as thumbnails)
or a **List** (with sizes and times), sorted by name (numbers in order: `p2` before `p10`), date
or size, folders first; the view and the order are kept in your browser. **Recent** shows the
newest files of the whole library. A filter by label and **Search in this folder** (names and
labels, any case, in the folder and below it) find files below the folder too.

- **Choosing files:** each file and folder has a box; **Shift** while clicking one chooses every
  one from the box clicked before; the box above them chooses all. For what is chosen:
  **Download** (one file as it is; several, or a folder, as one ZIP file, made as it downloads,
  the folders kept inside it), **Move** (into a folder: the library's folders are offered; `/`
  is the top), **Move to Files**, **Labels** (give labels, several by commas; take labels off),
  **Rename** and **Details** (one), **Delete** (a folder with everything in it).
- **Dragging** files (the chosen ones, if the one dragged is) onto a folder, or onto a part of
  the path above the files, moves them there.
- **The viewer** shows pictures, videos and sounds (played as they stream, with seeking), PDFs
  and plain text (any other kind is downloaded, never shown); **‹** and **›**, the arrow keys
  or a swipe on a phone go to the folder's file before or the next, as sorted.
- **Details** of a file: its folder, kind, size and time, the job that saved it (or you, for an
  upload or a move from Files), where it came from (the link the job found it at, opened in a
  new tab, and its values) and its labels; and what can be done with it.
- **Upload** (or drop files from your computer onto the library) sends files in pieces of 8 MB,
  each encrypted as it comes; a name that is taken is written over.

**Moving to Files.** **Move to Files** puts the files and folders chosen into a folder of your
Files (*From the library* by default; made if need be), their folders kept below it. Each file
is decrypted as it streams into Files, read back from there and compared, and only then deleted
from the library (a folder all of whose files went, too); a name taken in Files gets " (2)". A
file that fails stays in the library, and the page says why. It needs the library unlocked
while it runs: locking it stops the move, and what was not moved yet stays.

**Moving from Files.** In Files, select files or folders and choose **Move to the private
library** in their actions menu. Harvester's page opens with them: choose the library folder
(*From Files* by default; the files keep their folders below it) and **Move**. Each file is
streamed into the library, encrypted, checked (decrypted again and compared), then the original
is deleted (its versions go into the trash bin with it), and once all are done the originals and
their versions are removed from the trash bin too. A file whose name is taken in the library
gets " (2)". A file that fails stays where it was, and the page says why, per file; a file shared
with you is not yours to move, nor is one in a team folder (it belongs to everyone who shares
the folder; a team folder inside a folder you move is left out). Nextcloud may
still have the file in places Harvester cannot reach: a share you made of it (a recipient's
copy), a sync client's copy on your devices, a backup of the server.

**Forgot the password?** Under the unlock form, *Forgot the password?* takes the recovery key and
a new password. Changing the password (the Library's *Library password*, the current one given)
signs out your other browsers; the recovery key stays the same.

**Starting over.** *Reset the library…* (under *Library password*, or on the unlock page under
*Lost the recovery key too?*) puts the library back to how it was before you set it up: every
file, folder and label in it is deleted, for good, with its keys, and it asks to be set up anew
(a new password and recovery key). It needs no password, for someone who lost both, only your
tick that you understand. Jobs that save into the library wait until it is set up again.

**What the admin can and cannot do.** The admin sets how much each person may keep (10 GB by
default, counted as stored, encrypted) and can delete a person's library entirely
(`occ harvester:library-reset`), for instance after both the password and the recovery key are
lost. The admin cannot open it: without your password or recovery key nobody can read your files,
their names or labels, not even from a backup. What the admin of the server could still do is
change the app itself, or read the memory of the running app while your library is unlocked: the
encryption keeps your files safe at rest and in backups, not from the server while you use it.
A job's own settings and log (its folder, the names of the files it saved) are not hidden: a job
is a job like any other; what you upload or move there leaves no name in plain.

## Sources

- **Sources** (`ex_app/lib/harvester/sources/`), one card each on the *New job* page:
  - `site`: files linked from a website's pages, by a recipe (below).
  - `mail`: attachments of the messages in an IMAP mailbox (TLS), or the files they link to, or
    both (**Fetch**: *Attachments*, *Linked files*, *Both*; the form shows only the chosen part's
    options, the others keep their values), filtered by sender, subject, file name, type and
    size; read-only (`BODY.PEEK`, the folder selected read-only), so nothing
    is marked as read. Values: `{from}`, `{sender}`, `{subject}`, `{date}`, `{year}`, …
    A run asks little of the server: a sender that is a plain address or domain is searched for
    there, the headers come a hundred messages at a time, a message larger than the largest file
    is skipped unread, and a message whose attachments were all saved or skipped (or that is not
    the job's) is not read again until the job's server, folder, filters, types or sizes change.
    Only the attachment the run is at is held in memory. The progress log says what the search
    found (*Folder INBOX: 12 new messages, 3 from the sender and with the subject asked for*, or
    *no new messages, 40 done with in earlier runs*) and names each message of the sender and
    subject with what the job takes from it (*Message from `shop@example.org` of 2025-10-14,
    “Invoice”: 1 attachment, 2 links*, or *nothing to fetch: no attachment of the names, types and
    sizes asked for, no link the patterns take*); the first 50 of a run, the others counted in a
    line. The other messages are only counted. A message with nothing to fetch is no failure: it
    is done with, as is one whose files were all saved or skipped. New messages none of which is
    of the sender and subject make the line a warning naming the patterns (*Folder INBOX: none
    of the 12 new messages is from “shop@example\.org” with a subject like “Invoice”*): a
    pattern that never matches looks like a quiet mailbox otherwise. A folder the mailbox does
    not have fails the run with those it has (`LIST`), the closest to the job's first (regardless
    of case, with or without `INBOX/` or `INBOX.`), ten of them: *The mailbox has no folder
    “Rechnungen”. It has: INBOX/Rechnungen, Archive, INBOX*.
    **Linked files** (`sources/maillinks.py`) downloads the files a message links to ("Download
    your invoice"); a job saved before *Fetch* fetches as it did (its attachments, and the linked
    files too when its *Also the files linked in the message* was on: read so, not rewritten).
    The links: the HTML part's links and the addresses written in the plain text, http(s) only,
    of the **Link address** or **Link text** patterns (one at least; both given, both must match;
    an address in plain text has its line as its text), at most 10 a message. Never a `mailto:`
    or `tel:` link, nor one that unsubscribes or manages a newsletter (by its address, its text,
    or the message's `List-Unsubscribe`), nor a private address. Each goes through the checked
    download of the other sources (the guarded client: public addresses only, a redirect's too,
    at most 10 redirects of a tracker; the job's types and largest file), with no cookies,
    password or `Referer`; it is named as the answer names it (`Content-Disposition`, else the
    last part of the address it ended at: `{filename}`, `{stem}`, `{ext}` in *File name*), with
    the message's values and tags. A linked file is known by the message's ID and the link's
    address: fetched once, and a duplicate of a file the job saved is not saved again. A link that
    gives a web page instead of a file (a portal's sign-in) is sent to **Pages to the on-demand
    job**, one of your on-demand website jobs, whose recipe signs in and downloads it (its queue,
    as *Send to Harvester*; checked as a sent address is); without one, the log says *a page, not
    a file: …*. While you have no on-demand website job, the form says so under the list: record
    one for the portal (*Website*, *On demand*) first. Such a page, and a link that expired (404,
    410) or is closed (401, 403), is a line in the log once and skipped for good, not a failure of
    the run. A link whose site cannot be
    reached (a name that does not resolve, a connection that fails after the download's own
    retries, an error 5xx, a redirect to a private address) is no failure of the run either: the
    log says *Skipped … this time (tried again next run): … (try 1 of 3)*, the run's outcome
    counts it as *skipped this time*, and the message is read again next run for it; after its
    third run it is given up (skipped for good). Only the mailbox's own troubles (its sign-in, its
    folder, its server) fail a run. *Attachment names* is for attachments only; *Linked files*
    needs a link address or link text.
  - `feed`: the files of an RSS or Atom feed, newest first: its enclosures (podcast episodes) or
    each entry's link, through the checked download. Values: `{title}`, `{feed}`, `{author}`,
    `{date}`, `{year}`, `{filename}`, … The log says what the feed holds (*The feed “Reports”:
    20 entries, 18 file links*).
  - `media`: videos and audio from YouTube, Vimeo and the other sites yt-dlp supports (a video,
    or the newest entries of a playlist or channel). yt-dlp's `{tags}` and `{categories}` are
    lists: a tag per entry in Tags. A format of separate video and audio streams
    (YouTube's best, from 720p up) is joined with ffmpeg, without re-encoding: into mp4 where the
    codecs fit (H.264, AV1 with AAC), else mkv (VP9 with Opus). ffmpeg runs without the app's
    environment, as the browser does. The log says how many entries a playlist or channel listed
    (*30 entries listed (Entries per run: 30)*). Live and upcoming streams are skipped, counted
    in the log; an entry that cannot be had (private, removed) is skipped with a line in the
    progress log, and tried again next run. A video larger than the job's largest file is not
    downloaded (yt-dlp's `max_filesize`; one whose size yt-dlp learns only as it downloads is
    skipped for good too). yt-dlp's warnings are lines in the log (ten a run, each once), and its
    advice for its command line is said as the job's options (*--cookies* as *Set the job's
    account: Cookies*, *--username* as its User name and Password, *--list-formats* as another
    Format). *Impersonate a browser* has yt-dlp present itself as a
    browser (its own impersonation with `curl_cffi`, for sites behind Cloudflare that answer it
    with 403);
    extractors that need it use it anyway. For galleries, the same option is gallery-dl's browser
    emulation (Chrome's headers and TLS ciphers), and Harvester's own downloads of its files
    impersonate a browser as the
    [administrator's guide](admin.md#bot-checks-the-browser-disguise-and-impersonation) describes.
  - `gallery`: images of galleries, albums and profiles on the sites gallery-dl supports;
    gallery-dl lists them, Harvester downloads them with its checks and the page as `Referer`.
    Its values are gallery-dl's for the file; a list of texts stays a list (`{tags}`: a tag per
    entry in Tags), a site's tags by kind become one list each (e621's `{tags_general}`,
    `{tags_artist}`, …); Danbooru's `{tag_string}` is one text (the tags separated by spaces).
    The form offers them under Tags.
    The log says how many files gallery-dl listed; when it lists part of the gallery and then
    fails (a page of many), the files it listed are taken, a warning names its error, and the
    run does not count as a complete pass.
  - `remote`: the files in a folder of a WebDAV, SFTP, FTP or S3 server, a Nextcloud public
    share, Google Drive, Dropbox, OneDrive and other rclone remotes. The log says how many files
    rclone listed in the folder, or that *Files* took none. The job's account is an
    rclone configuration with one remote (OAuth tokens from `rclone authorize` on a computer).
    Only remotes of other machines: every one of rclone's storage services (54 in rclone 1.75,
    from S3, B2 and Azure to pCloud, Mega, Proton Drive, iCloud Drive, Jottacloud, SMB, Storj
    ...), not local files, the wrappers (alias, crypt, union, ...), DOI, HDFS, Sia or Oracle
    Object Storage, whose files, servers or sign-ins the app cannot check. No commands, no private
    hosts, no credentials from the app's machine (`env_auth`, `use_msi`, ...). A new rclone's
    remotes are refused until they are looked at (`scripts/rclone_backends.py`, then the lists in
    `sources/remote.py`; a test fails until each is in one).
    Refreshed tokens are kept as the job's session, for that account only: one set up anew wins.
    **Set up with rclone**, beside the account's field, asks rclone's own configuration
    questions one at a time (`rclone config` without a terminal, in a throwaway configuration):
    the kinds of remote allowed, no advanced settings,
    files or commands. Where a provider signs in with a browser, there are two ways: **Sign in
    here** runs `rclone authorize` in the app and shows the provider's sign-in in the app's
    browser (as the recorder does), which may open rclone's listener `http://127.0.0.1:53682/`
    and no other local address while it runs; rclone's token answers the question. One sign-in
    at a time in the app (rclone's port is fixed), ten minutes at most, never through the proxy.
    Some providers refuse such a browser (Google: "This browser or app may not be secure"); then
    run the `rclone authorize "<type>" ...` command it shows on your computer and paste what it
    prints. The finished remote, checked as a run checks it, goes into the field to be reviewed
    and saved with the job (or *Save account*).
  - `releases`: the files attached to a repository's releases on GitHub, GitLab (gitlab.com or
    a server of its own, projects in groups of groups), Codeberg or another Forgejo or Gitea
    server, newest first (prereleases if asked, drafts never), filtered by a pattern on the
    file's name; values `tag`, `version`, `name`, `repo`, `year`. A token (the job's account)
    for private repositories and GitHub's request limit. **Newest releases** takes the files of
    that many releases only (`0`, the default: every release on the pages read, as before; the
    `app-releases` template: 1), so a new job does not fetch a whole release history. The log
    says how many releases were looked at, drafts and prereleases left out and files matching; a
    forge that fails names its host and answer (*github.com answered 502 for the releases of
    o/r*), or the address it could not reach.

## Templates

- **Templates** (`ex_app/lib/harvester/presets/*.json`), jobs with a few parameters, one card
  each on the *New job* page. A parameter may suggest values (`suggestions`: values, or
  `{value, label}` shown by the label, each passing its `check`), offered as buttons on the card:
  every template suggests schedules, the media ones their quality (yt-dlp formats from 480p to
  the best, joined video and audio, or audio alone), others folders, names, magazines, years or
  file patterns:
  - `heise`: heise's magazines (iX, c't, ...) as PDF for a subscription;
  - `pdfs-on-a-page`: the PDFs linked from a page;
  - `mail-invoices`: invoices (PDF attachments) from a sender;
  - `podcast`: a podcast's episodes;
  - `video-channel` and `channel-audio`: a channel's newest videos, or their audio;
  - `video-on-demand`: an on-demand job for the videos you send it, into one folder;
  - `save-page`: an on-demand job that saves the pages you send it (*Fetch a URL…*, *Send to
    Harvester*) as files named after their titles: PDF, HTML or Markdown (its parameter *Saved
    as*), for receipts, order confirmations and articles that exist only as a web page;
  - `gallery`: a gallery or album's images;
  - `nextcloud-share`: the folder of another Nextcloud's public link;
  - `app-releases`: an application's release downloads, of its newest release.

## Accounts

- **Accounts:** a job's username and password, token or rclone configuration are your sensitive
  preferences in Nextcloud (encrypted); the page only shows whether they are set. Besides a
  password, a job signs in with:
  - **one-time codes** (`otp.py`, TOTP): a recorded sign-in's code field gets the current code
    from the secret an authenticator app would be given (base32 text or the `otpauth://` link);
  - **cookies** (`cookies.py`) of a browser you signed in with: a cookies.txt export or a
    Cookie header's `name=value` pairs, for websites, feeds, yt-dlp and gallery-dl (as a 0600
    file, removed after the run, never on a command line);
  - **HTTP Basic** for feeds and websites without recorded steps, sent only to the site's own
    host and scheme;
  - **OAuth2** for mail (Gmail, Outlook or any provider's token endpoint): a client ID and secret
    and a refresh token sign in with XOAUTH2; a refresh token the provider replaces is kept.
  - **a mailbox for codes** (`code_mailbox`, websites): the IMAP mailbox a sign-in's code comes
    to, `key = value` per line: `host`, `user`, `password`; `port`, `folder`, and `auth` with
    OAuth2's `client_id`, `client_secret`, `refresh_token` (and `token_url`) as for mail. Without
    a user and password of its own, the job's username and password sign in to it.

## Recipes

- **Recipes** (`ex_app/lib/harvester/recipe.py`): the steps to sign in (replayed in Chromium;
  without steps the pages are fetched over HTTP), the listing to start at, levels of links to
  follow (a year, then its issues), the file links, and the next page's link. Each level has
  a selector and a pattern: a regular expression on the link's URL whose named groups
  (`(?P<year>\d{4})`) become values.
- **Numbered pages:** a listing paged by numbers (`‹ 1 [2] 3 … 9 ›`) instead of one "next" link
  has `"next": {"kind": "number", "selector": <the numbers' container>, "level": 0}`
  (`harvester/pagination.py`). On each page the walk takes the current page's number (the one
  marked with `aria-current` or a class like `active`, `current` or `selected`; else the one
  number that is no link; else `?page=`, `/page/3` in the address; else its own count) and
  follows the number one higher: a link, or a button it clicks (`"buttons": true`, which needs
  the browser). It ends at the last number, after *Pages*, or at known files, as with a link.
  A next without `kind` is the single link it always was.
- **Scroll to load more:** the step `{"action": "scroll"}` (`"rounds"`: at most 1 to 100, 20 by
  default) scrolls the page to its end until it stops growing (no new links, elements or
  height two rounds in a row, each round waiting half a second, or up to three seconds on a page
  that never goes quiet; or after a minute), for a listing that loads more as it is scrolled; a
  **Load more** button's clicks wait alike. The listing the steps end on is read in their tab,
  as they left it; with a kept session the sign-in is skipped but the steps after it still run.
  Ordinary
  scrolling is never recorded: a position depends on the window's size and the page's state,
  and replays wrongly in a job's window; a **Load more** button is a click, recorded as one.
  The step loads the whole listing before the job reads any of it, however few files the run
  then takes; for a long listing, read it as it is scrolled instead (below).
- **Read as it is scrolled:** `"next": {"kind": "scroll", "level": 0}` (no element) is a next
  page that is the same page scrolled further. The job reads the links the listing shows, then
  scrolls it to its end until more of the level's links come (two tries of the scroll step's
  waits), reads only those new ones, and so on: each batch is a page of its own, so the listing
  ends where a listing of pages ends: when no more comes, after *Pages* (a batch each), at known
  files (*Stop at known files*: a batch of only known files scrolls no further), at *Files per
  run* or the run's time. It needs the browser. In the recorder, **Read it as it is scrolled**
  (beside *Next page: none*) sets it for the level of the page shown, and takes the place of a
  scroll step at the steps' end. A recipe with that step and no next page works as before.
- **Steps in frames:** recorder.js runs in every frame of the page, cross-origin ones (a consent
  banner's, a sign-in's) included. A step done inside a frame keeps the frame's path from the
  page down, `"frame": [{"selector": "iframe[title=\"Consent\"]", "url":
  "https://consent.example/cmp", "name": "…"}, …]`: each frame's element in its parent, its
  address without query and fragment, and its name. A replay finds each frame by its selector,
  else by its address (a query that changed since the recording does not matter), else by its
  name, waiting for the page to build it. The recorder says where the mouse or the focus is
  (**Acting in: the page**, or **Acting in a frame: consent.example (1st level)**), and the
  Steps list marks a frame's steps (`⧉ in frame consent.example`), as do the log's step labels
  (`step 2 (click “Akzeptieren” in frame consent.example) failed`). Picks (links to follow, file
  links, the next page) are the page's own: one inside a frame is refused with the frame's
  address, to open and pick on directly. A step without `frame` acts on the page, as before.
- **Optional steps:** a step with `"optional": true` is best effort, for what shows only
  sometimes (a consent banner on the first visit, a notice). It waits 5 seconds at most for its
  frame and element; when it fails (not there, not visible, detached) the run goes on, logs
  `step 2 (click “Akzeptieren”, optional) skipped: <why>`, keeps no picture and counts no
  failure. A stop is never taken for such a failure. Each step in the recorder's Steps list has
  its switch **optional**; a click whose text reads like a consent button (*Accept*, *OK*,
  *Alle akzeptieren*, *Zgadzam się*, …) gets the hint **make optional?**, never more.
  **Test the recipe** lists the steps it went on without apart from the problems.
- **Light browser:** a website job's **Light browser** (on for new jobs; off for jobs saved
  before it existed, until switched on) has its browser skip images, fonts and videos while it
  walks the site: each would otherwise come through the browser's checks, uncached (Chromium's
  cache is off behind them). The links of pictures are found all the same, as the walk reads an
  image's addresses from its attributes (`src`, `srcset`, `data-src`, …), not the image loaded.
  A picture of a failed step (**Show what the browser saw**) then shows the pages without their
  images and in a fallback font. Ignored for a disguised browser (**Disguise the browser**: a
  page without its images looks automated) and for jobs that keep pages (saved as PDF, HTML or
  Markdown, or the files they load captured), which need them as they look.
- **Cookie banners:** a website job's **Dismiss cookie banners** (on for new jobs; off for jobs
  saved before it existed, until switched on) has its browser answer the common cookie banners
  on its own as they show, in the steps and on every page of the walk, in frames too, and in the
  recorder's browser and its test (`browser/consent.js`): OneTrust, Cookiebot, Usercentrics,
  Didomi, Quantcast (TCF), TrustArc, Borlabs, Klaro, Sourcepoint (its message in a frame of its
  own, often at the site's own name), CookieYes and its older CookieLawInfo, Complianz, Osano,
  Iubenda, consentmanager.net, Cookie Script, Termly, Axeptio, Cookie Notice and Google's Funding
  Choices by their own reject buttons, else a button whose whole text is *Reject all*, *Alle
  ablehnen*, *Odrzuć wszystkie*, … or, without one, *Only necessary*, *Nur notwendige Cookies*,
  *Tylko niezbędne*, …; such a button counts only inside a known manager's banner, or inside a
  dialog or a floating banner (named cookie, consent or gdpr) whose text speaks of cookies.
  Nothing else is clicked, and the recorder records none of it. The run's progress log says so
  on the page where it happened (*OneTrust's cookie banner dismissed on shop.example: “Reject
  All”*, *A cookie banner dismissed on …*), once a manager in a run (and once for the banners of
  none), not on every page of the walk. A click a recipe recorded on such a banner (a known
  manager's element, *Accept all*, …) is optional then: the banner may be gone, and a run as well
  as **Test the recipe** in the recorder (whose browser has the form's option) go on without it. A
  banner of another kind still takes a recorded click (optional, as above).
- **Pauses and retries:** a step with `"pause": 5` waits that many seconds (above 0, at most 60)
  before it, for a page that needs a moment after the step before. A step with `"retry":
  {"times": 3, "delay": 2}` is tried again up to 3 more times (1 to 10), 2 seconds apart (0 to
  60, 2 without), when it fails as a step fails: its element or frame not there in time, its
  popup not opened, its wait not met. After its last try it fails as before (an optional step is
  skipped). A stop ends a pause or a delay at once and is never tried again. The run's log says
  `step 3 (click “Search”): pausing 5 s before it` and `step 3 (click “Search”) failed, trying
  again in 2 s (attempt 2 of 4): <why>`. Recipe files keep both; the recorder's Steps list edits
  them (**pause, retry**).
- **Kinds of step other recorders have** (`harvester/stepoptions.py`, replayed by
  `harvester/sources/stepplay.py`), for what a sign-in or the way to the files may need:
  - **Double and right clicks:** a click with `"count": 2` (a double click) or `"button":
    "right"` (a context menu; `"middle"` too). recorder.js records them as you do them; the Steps
    list switches a click between **click**, **double-click** and **right-click**.
  - **Dialogs:** a click or a key that opens the page's own dialog (*Delete?*, a prompt, *Leave
    the page?*) answers it with `"dialog": "accept"` (and `"prompt": "text"` for a prompt) or
    `"dismiss"`. Without, a dialog is cancelled, as before. The recorder answers a dialog OK,
    says so on the panel and records it on the step before; its Steps list switches it to
    **Cancel** (or the prompt's text).
  - **Typing key by key:** a fill with `"typed": true` types its text key by key (40 ms apart)
    instead of setting the field's value, for a field that ignores a value set at once or a code
    split into boxes (**type key by key** in the Steps list).
  - **A key on the page:** a press without an element (`{"action": "press", "key": "Escape"}`)
    goes to what has the focus: Escape on the site's own dialog.
  - **Waiting for an element:** `{"action": "wait", "selector": "#result", "text": "results",
    "timeout": 30}` waits until the element shows (with that text in it, if given), or with
    `"state": "hidden"` until it is gone (*Please wait*): 30 seconds by default, 300 at most. It
    fails as a step does when the time is up (an optional one goes on). In the Steps list, **then
    wait for an element…** after a step picks the element on the page; the list edits its state,
    text and time.
  - Left out on purpose: a recipe's own scripts (a shared recipe could take the session with it),
    drag and drop and uploads (a job has no files to give), variables read from the page into
    later steps, conditions and loops beyond what optional steps, *each* and **Load more**
    already do.
- **Chrome's Recorder** (`harvester/chromerecorder.py`): **Import from Chrome's Recorder** in the
  form (under the recipe) takes a recording of Chrome DevTools' Recorder panel (*Export as JSON*)
  and makes its steps the recipe's (the rest of the recipe stays; Save keeps them):
  navigations, clicks and double clicks (their button), hovers, changes (a field's value, a
  list's choice), keys (with the modifiers held: `Control+a`), waits for an element (shown, or
  gone for a count of 0), the window's size, steps in a frame (by its place) and in a popup
  (*popup* and *opener* steps), and the address a step asserts it led to. Chrome's selectors
  become Playwright's: CSS as it is (`pierce/` too: Playwright's CSS goes into open shadow
  roots), `xpath/` as `xpath=`, `text/` as `text=`, `aria/Name[role="button"]` as the role and
  name, the others the step's alternatives. **A password typed in the recording is never kept:**
  its step fills in the job's password, the field before it the job's user name. What a recipe
  has no step for is left out, and the form says so: a scroll to a place, a script's expression,
  a close, network conditions. **Export for Chrome's Recorder** downloads the recipe's steps as
  such a recording (`<name>.recording.json`), for Chrome's Recorder to replay or to turn into a
  Puppeteer, Playwright or Cypress script: Harvester's own steps (a credential, a code from
  e-mail or the phone, choices, a popup, a person's step, scrolling to load more) are custom
  steps that Chrome's replay passes over, a credential only by which one it is, never its value.
  Each step carries Harvester's own beside it, so a recording exported and imported again gives
  the same steps.
- **Selectors with alternatives** (`harvester/selectors.py`): recorder.js finds a step's element
  by every selector that matched it alone when it was recorded, ranked as Playwright's codegen
  ranks them: a test id (`data-testid`, `data-test`, `data-qa`, `data-cy`), an id that does not
  look generated (`:r1:`, `ember123`, hashes), its role and accessible name
  (`internal:role=button[name="Sign in"s]`), `aria-label`, `name`, stable classes, its text
  (`span:text-is("Accept all")`), its place among its siblings last; within the nearest
  ancestor with a test id or id when that makes one unique (`#login input[name="user"]`). A
  role is only written where its name is certain (no pictures, icons from CSS or hidden text
  inside). The step keeps the best as `"selector"`, the rest as `"alternatives"`. A replay
  (`selectors.resolve(page_or_frame, step)`) takes the selector once it finds anything; after
  2 s without, the first alternative that finds exactly one element, within the step's time,
  and the log says `step 3: selector repaired (#old → [data-testid="go"])`. Levels and the file
  links keep alternatives that matched the same links (within a stable ancestor, the links'
  own classes, their file type: `a[href$=".pdf" i]`), tried when the selector's links match
  none of the pattern (`level 1: selector repaired (…)`, `file links: …`); the next page's link
  its own, tried when it is not on the page (`next page: …`). The recipe stays as it is, each
  repair is said once a run and **Test the recipe** lists them. Over HTTP the role selectors of
  links and buttons and `text-is` work too. Recipes without alternatives run as before. For
  the next page's link a `rel="next"` comes first, and its place only when nothing else finds
  it: a pager without classes (`‹ 1 2 ›`) is found by its `›`, never as its first link, which
  on page 2 is "‹ previous".
- **The listing where the steps end:** a listing picked on the page the recorded steps lead to
  (nothing browsed since), whose address carries a token of the visit (`code`, `ticket`,
  `token`, `sid`, `session`, `state`, `sig`, `signature`, `expires`, `X-Amz-*`, …), is no
  address in the recipe: the job starts where its steps end. The recorder warns of such tokens
  in the listing's address and in a step's (an address typed, Back or Forward to a sign-in's
  return address), as they are likely spent when the job runs.
- **What the recorder records:** clicks, fills (one per field: a field Enter submitted is not
  filled again, and the click on the submit button the browser makes for Enter is none), a
  list's choice (`{"action": "select", "value": …, "label": …}`, replayed by its value, else by
  the text it shows), a checkbox's label as one click (not also the click the browser passes on
  to the box), text edited in place (`contenteditable`, a fill), and the keys that work a list of
  suggestions in a combobox or autocomplete (↑, ↓, Escape, Tab, Enter: steps "press"); Enter in a
  field is a step too, other keys are what they type. A file to upload is refused with a message
  (a job has none). A click on an element that showed only under the mouse (a menu opened by
  `:hover` or by a script) comes after a step `{"action": "hover"}` over the menu. Elements in
  open shadow roots are recorded with a selector through their host (`#box #user`, which
  Playwright follows into the root); a click in a closed one is recorded on its host, and the
  recorder says so. A password is never recorded: a field that was ever of type password, or has
  `autocomplete="current-password"` or `new-password`, stays one when a "show password" switch
  makes it text, and its step fills in the account's. A one-time code is recognised by its name
  or `autocomplete="one-time-code"`, and after a password also as a field named `code`, `otc`
  (Microsoft's) or `challenge` (Nextcloud's), or one for 6 to 8 digits.
- **Popups:** a tab the page opens while recording (a "Sign in with …" window) is shown, and is a
  step `{"action": "popup"}`: the steps after it act in that tab. When it closes itself, the page
  that opened it is shown again, a step `{"action": "opener"}`. A job waits for the popup (the
  step's time) and acts in it, and goes back once it closed.
- **Waits:** a click or a press after which the page went to another address keeps it as a
  pattern, numbers and tokens left open and any query
  (`"wait": {"url": "^https://shop\\.example/orders/\\d+(?:[?#].*)?$", "selector": "#next"}`),
  and the next step's element. The replay waits for both (the step's time), then a short while
  for the network, instead of up to 15 seconds for a page that never goes quiet. A step without
  `wait` waits for the network as before.
- **Listing pages** are read once their level's links (or one of their alternatives, or the
  element a `wait_for` waits for) are on the page, a next page once they changed, and then a
  short while (two seconds at most) for what a script still loads, not up to 15 seconds for a
  page that never goes quiet (analytics, polling). A page whose links do not show within five
  seconds (a sign-in, a listing built slowly) still gets the network's whole wait.
- **Values:** the download URL (`{url}/download`), the file's name
  (`{year}/iX {year}-{issue:02d}`) and the tags (`{year}`) are templates of the link's values:
  the pattern's groups and `url`, `text`, `page`, `host`, `filename`, `stem`, `ext`, and in the
  file's name and tags `{disposition}`: the name the site gives the file as it sends it
  (`Content-Disposition`, `filename*` before `filename`; else the last part of the address it
  came from), without folders, control characters or leading dots, 200 characters at most. Such a
  file is downloaded first and then put where its name says; what tells it apart from the next
  run's files is still its link. A value's last dots before a dot are dropped: a title
  `We tried.` in `{title}.{ext}` gives `We tried.mp3`, in every source's *File name*.
- **More of a recipe:** a fill step's value may hold dates, filled in at each run in the job's
  time zone: `{today}` (`2026-11-02`), `{today-30d:%d.%m.%Y}`, `{today+1w}`, `{today-1m}`,
  `{year}`, `{year-1}`, `{month:02d}`, `{day}`; other braces are typed as they are. The file
  links may have `"key": "{year}-{issue}"`, a template of their values that tells files apart
  instead of their address (for addresses that change), and `"click": true` for elements that
  give the file when clicked (a button, a form, a script, a blob; no address): the job clicks
  each in the browser, its pattern searched in the element's text (an icon's `aria-label` or
  `title` where it has none), and keeps what the click gives: the browser's download (also one a
  tab or popup it opened starts, or the page it opened starts a moment later), or the file a tab
  or popup it opened shows (a PDF in the viewer, a picture), or the file it took its own tab to;
  a file a tab shows is fetched by its address with the browser's cookies, as other file links
  are. Each is checked as any download (its types, its smallest and largest size, before
  anything is copied; never a web page: a click that only leads to one fails its file after ten
  seconds); the tabs it opened close and its own tab goes back to the listing. `{disposition}`
  is the name the file came with. Unless the recipe has a key, such a file is told apart by its
  listing (the address the listing was opened at, so that a file pushed to `?page=2` keeps its
  key; below a clicked level, the element that opened it, so that each row's dialog is its
  own), its text, and where the level reads values (**Pick a value** beside them: a date, a
  title), their texts: elements of the same text (every invoice's *Download PDF*) are told
  apart so, and each is clicked where it is then, found again by its text and values if the
  page moved it. Without a value that tells them apart only the first is taken, and the progress
  log says so. Values that change while the file stays (*open*, *paid*, an amount still due)
  would make it new: give such links a key of the values that stay (`"key": "{date}"`). Pages of
  such elements are told from the next page by their values' texts too. Each level (an entry of
  `follow`, or `links`) may load more of its pages before they are read: `"scroll": 20` (rounds, as
  the scroll step) and `"load_more": "button.more"`, clicked until it is gone or the page stops
  growing (50 times or a minute at most). These need the browser, as does a next page that is a
  button (`"buttons": true`): over HTTP such a page says so instead of ending after page one.
  A recipe is checked when the job is saved: the kinds of its parts (text, numbers, lists), the
  actions, credentials (`username`, `password`, `totp`) and keys of its steps (`Enter`, `Tab`,
  `Control+A`, one character, ...), its dates, the next page's level, the key's values.
- **Levels that are clicked** (`harvester/sources/clicks.py`): a level of links to follow may
  have `"click": true` for elements without an address that open an entry (a row, a card, a
  button): `{"selector": "tr.invoice", "pattern": "^Invoice (?P<number>\\d+)", "click": true}`.
  Its pattern is searched in each element's text (as a clicked file link's), whose groups are
  values for the levels below; the elements are told apart by their text and their values'
  texts, else their place. The
  job clicks each in turn, takes where it lands (its tab at another address, a new tab or
  popup, or the page changed in place: a single-page app's route, a dialog), waits for the
  next level's elements there (five seconds, then for the network to go quiet), reads the
  next level, and returns to the listing: the new tab closed; else **Back** (after an address)
  or **Escape** (after a change in place) while that shows the listing as it was (its elements,
  their texts, no more of the next level's); else the listing opened again at its address with
  its level's `scroll` and `load_more` done again. Then the next element is found by its place,
  else by its text. A click that changes nothing within the step's time, or whose element is
  gone, is a gap of the run (`level 1: clicking “Invoice 7” failed: …` in the log), and the
  walk goes on. The limits: a listing opened again starts at its address, so pages reached by
  buttons without an address (`"buttons": true`) and steps after its address are not done
  again; an element needs a text (or an `aria-label`, a `title`).
- **Exports a site prepares first:** a step clicks **Create export** or **Generate**, and the
  file comes a while later: a link appears, a status changes, a list's entry turns ready. A level
  (an entry of `follow`, or the file links) waits for it with `"wait_for": {"selector": "tr.ready
  a.download", "timeout": 600, "reload": 30}`: on each of its pages the job looks for the element
  every second, reloads the page every `reload` seconds if given (at least 5: a list the server
  updates), and goes on once it shows, at most `timeout` seconds (1 to 1800, 300 without one);
  then its links are read and downloaded as before, clicked file links too. An element that never
  shows fails the run (`tr.ready a.download did not show within 600 s (the file not ready
  yet?)`), and the next run tries again. The log says what it waits for; a stop ends the wait at
  once. It needs the browser; a JSON listing has no page to wait on. The recorder has no button
  for it yet: add it to the recipe's JSON.
- **Choices** (`harvester/choices.py`, `harvester/sources/choose.py`): one recipe for every
  account or contract at a bank, every year, every child at a school portal. The step
  `{"action": "each", "selector": "select#account", "values": "options"}` is a choice point:
  the steps after it and the walk of the listing are done once for each option of the
  `<select>` (those that can be chosen, without an empty placeholder), the option chosen first.
  A custom dropdown has `"option"`: its entries' element, shown by a click on `"selector"` and
  each chosen by its text. `"values": ["2024", "2025"]` is a fixed list instead (a `<select>`'s
  option by its value, else its text; without `"selector"` nothing is chosen, the value is only
  used), and `"pattern"` keeps the options whose text it matches (at most 100 choices). The
  choice's text is `{choice}` (its value `{choice_value}`) in the file names, tags and the file
  links' key, in the listing's address (`"start": "https://…/years/{choice}"`) and a JSON
  listing's (its address, a body's `"{choice}"`), and in the steps after it (a value filled in,
  an address opened). Files are told apart per choice: the same address may give each account
  its own statement. A choice is named in its files' keys by what stays: a list's value (the
  account's number, where its text may show a balance), the pattern's named groups where it has
  them (`(?P<number>\d{4})`), else its text; two dropdown entries of one text (two accounts
  *Checking*) are each chosen, numbered in the keys. For the next choice the job opens the
  address the page had at the step and chooses again there. A choice that fails (an option gone) is
  a gap of the run, said in the log (`the choice “Savings” failed: …`); a later choice whose listing
  is empty is said too, not taken for a sign-out. One step `each` a recipe, after the sign-in, and
  only in the first tab; it needs the browser.
- **Values from the page** (`patterns.page_values`): a level of links to follow or the file
  links may take `"values"` from the page around each link, not only from its address: the
  link's text, an attribute, or an element near it (`{"name": "date", "closest": "tr",
  "selector": "td.date", "attribute": "", "regex": "...", "type": "date"}`: the link's row or
  card, the element in it, its attribute or else its text, narrowed by a pattern whose named
  groups are values too). A value is `text`, a `number` or a `date`: dates as English, German and
  Polish pages write them (`2026-11-02`, `02.11.2026`, `2. November 2026`, `2 listopada 2026`,
  `November 2, 2026`, `listopad 2026`; numbers day first) become `2026-11-02`, with `{year}`,
  `{month}` and `{day}` where the address's pattern gives none. They name files and tags as the
  pattern's groups do; a value its element or pattern does not find is missing (a file name
  naming it fails that file, a tag naming it is left out). Read alike over HTTP and in the
  browser; a level without values reads its links as before.
  A value with `"many": true` is a list: the texts of every element `selector` finds in the
  link's row or card, its tag chips say (`{"name": "tags", "closest": "div.card", "selector":
  "ul.tags a", "many": true}`); each is cleaned of a leading *#* and a count after it
  (*sky (123)*, *sea 1.2k*), repeats are left out, and a pattern (if any) keeps those it matches.
- **Values of the pages** (`harvester/pageinfo.py`): every listing page a walk opens (the
  listing, each page a level's link opens, the page each file link sits on) gives
  `{page_title}` (`og:title`, else `<title>`, without a *| Site* or *- Site* at its end that
  repeats the site's name), `{site_name}` (`og:site_name`, else `application-name`, else the
  host), `{page_date}` (`article:published_time`, `og:updated_time`, JSON-LD's `datePublished`
  or the first `<time datetime>`, with `{page_year}`, `{page_month}` and `{page_day}`) and
  `{page_lang}` (`<html lang>`). A level to follow may read more on the page its links open:
  `"page_values"`, as its values but without `closest` (`{"name": "author", "selector":
  ".byline"}`, `{"name": "tags", "selector": "ul.tags a", "many": true}`). They go down to the
  next levels and the file links as a level's values do, a deeper page's winning; a page value's
  name never makes a link's pattern disagree with it.
- **Tags from lists**: a job's tag that is a list value alone (`{tags}`) gives a tag per entry,
  20 at most per file (the log says once per file how many more were left out); in a file name,
  or a tag of more than the value, a list's entries are joined with a comma.
- **Listings in JSON** (`harvester/jsonlist.py`): the file links may be `"kind": "json"`, for a
  site whose page fetches its listing (an XHR): the request's address (`{year}` and the like from
  the levels before), the path to its items (`data.items`: JSONPath's dotted form, with `[n]` and
  `*`), an item's fields for the file's address and its text, values from fields
  (`{"name": "date", "field": "issued", "type": "date"}`), and a page parameter (`{"param":
  "page", "first": 1, "step": 1}`: a page number, or an offset) set for each page until one has
  no items, or the job's *Pages*. The job asks for it as for a file: the guarded HTTP client,
  with the browser's cookies when it has a browser (not the browser's own `context.request`,
  which passes by its routes); at most 16 MB, 64 levels deep and 1000 items a page.
- **JSON listings asked for with POST** (`harvester/jsonrequest.py`): a listing may be a POST
  (`"method": "POST"`) with its `"body"`: JSON (a GraphQL query and its variables, say) or a
  form's text (`year=2026&page=1`), and its `"content_type"`. A text in the body that is only a
  value's placeholder (`"{year}"`, `"{choice}"`) takes the walk's value, with its type. The
  `"headers"` are those the page sent that matter: `x-requested-with` and GraphQL clients' as
  text, and a token that changes (`x-csrf-token`, `authorization`, …) never as text but as where
  a run reads it: `{"from": "cookie", "name": "XSRF-TOKEN"}` (the job's cookies),
  `{"from": "meta", "name": "csrf-token"}` (the `<meta>` of the page the listing is read from) or
  `{"from": "storage", "name": "auth", "prefix": "Bearer "}` (its `localStorage`, the browser
  only). A token copied into the recipe would be spent by the next run and would travel with an
  exported recipe; where it comes from stays right. A token found in none of them is left out:
  the job sends its cookies, the Referer and an `Origin`. Pages are counted in the body
  (`"page": {"param": "variables.page", "first": 1, "step": 1, "in": "body"}`: a field's path,
  or a form's field), or chained by a cursor: `"cursor": {"from":
  "data.invoices.pageInfo.endCursor", "to": "variables.after", "in": "body", "more":
  "data.invoices.pageInfo.hasNextPage"}` reads the next cursor from each answer and sends it as
  the next request's variable (or, without `"in": "body"`, as the address's parameter `to`), while
  `more` is true; `{"from": "next"}` without `to` follows an answer's next page's address. A
  missing cursor, or one seen before, ends the listing; *Pages* still bounds it. Every request goes
  through the guarded HTTP client, a next page's address too, checked before it is asked for.
- **Pages saved as files** (`harvester/sources/keep.py`): for what exists only as a web page (a
  receipt, an order's confirmation, a payslip, an article), the file links may have `"save": "pdf"`,
  `"html"` or `"markdown"`: each page a link leads to (its address, or what an element that is
  clicked shows) is opened in the job's browser, settled (the network quiet, scrolled to its end so
  that lazy pictures load: the level's `"scroll"` rounds, else 3) and saved, not downloaded. `pdf`
  is Chromium's print (A4, with backgrounds); `html` one file with the page's stylesheets, pictures,
  fonts and frames inside: Chromium's snapshot (MHTML, as *Save page as* makes it: the page as it
  shows it after its scripts, without them), each resource turned into a `data:` address
  (`harvester/mhtml.py`), since MHTML opens only in Chromium's browsers and Nextcloud shows none.
  Nothing in it runs: no event handlers (`onclick`, `onerror`, …), no `javascript:` addresses, and a
  policy `script-src 'none'` in its head; `markdown` the main content as Readability finds it
  (paragraphs scored for their containers, menus, sidebars, forms and hidden parts left out) with
  its headings, lists, tables, links and pictures (`harvester/pagetext.py`, on BeautifulSoup: no
  other dependency), under the title and the address. The file's name may hold `{title}`, the page's
  title (a stand-in, the link's text, until it is saved; `{disposition}` is the title with the
  extension), and gets the extension where it lacks it. Pages are told apart by their address or the
  recipe's key, as files are. A page that shows a sign-in is a web page instead of the file (*signed
  out?*), one that answers an error fails alone; a saved page passes the size checks (200 MB at
  most) and the job's file types, which must take what is saved (`any`, or `pdf`, `html` or
  `markdown`; else the job is not saved). A recipe's own `"save"`, beside its `start` and without
  levels or file links (`{"start": "https://…", "save": "pdf"}`), saves the start page itself, where
  the steps end: the template `save-page` is such an on-demand job, whose start is each page sent to
  it.
- **Watching a page** (`harvester/pagewatch.py`): a recipe's `"watch"`, beside its `start` (or
  its steps) and without levels or file links, saves no file but compares the page's text with
  the last run's: `{"start": "https://…/prices", "watch": {}}` watches the whole page,
  `"watch": {"selector": "main .prices"}` the text of the selector's elements. The text is what
  a person reads (no scripts, styles or templates), a line per block with its whitespace
  collapsed, so a change of spaces, indentation or line breaks alone is none. The first run keeps
  the text (*Watching …: its text is kept*); a later run that finds it changed logs *The page
  changed:* with an excerpt of the lines gone (`-`) and come (`+`), at most 300 characters, and
  notifies you with it; the run's outcome says *The page changed:* with the excerpt on one line
  of at most 100 characters, or *The page is as before*. A page that changes on every visit (a
  counter, the time) changes on every run: watch a selector of the part that matters. A selector
  that finds nothing fails the run, or where it found the text before, ends it as a changed site
  (told once). The job keeps at most 200,000 characters of the text, in its database. **Test the
  recipe** reads the text and says how long it is, keeping nothing.
- **Files a page only shows:** the file links may have `"capture": ["application/pdf"]` (media
  types, `image/*` for any picture, at most 10; never `text/html`): each page a link leads to is
  opened and the job keeps the files of those types that it loads (its own requests, its frames'
  and popups'; a PDF a viewer fetches), those it embeds without loading them (`<embed>`,
  `<object>`, a frame's address: a headless browser shows no PDF viewer, so they are fetched with
  the browser's cookies), and its `blob:` addresses (read in the page). At most 20 files a page,
  each at most 64 MB and the job's largest file, each checked as a download (its types and
  sizes); `{filename}`, `{stem}`, `{ext}` and `{disposition}` are the file's, `{title}` the
  page's, the link's other values stay. A file is told apart by the page's key and its address
  (a blob's by its content); a page whose files were all placed is marked done and not opened
  again (one that gave none is, next run). `save` and `capture` exclude each other, and both
  have the job use the browser (without it, a page could not be rendered: the job says so).
- **Pictures at full size:** file links may be pictures (`img`, `picture`): a picture's address
  is its largest candidate of `srcset` and its `<picture>`'s `<source>`s (by width, else by
  density), before it an attribute that names the full size (`data-full`, `data-zoom-image`,
  `data-large-file`, …) and after it the lazy-loading ones (`data-src`, `data-srcset`,
  `data-original`, `data-lazy-src`, …), its `src` last unless it is a placeholder (a `data:`
  address, `blank.gif`, `spacer.png`, `1x1.gif`, a name with `placeholder`); its text is its
  `alt` (`harvester/images.py`). Alike over HTTP and in the browser, in the recorder too.
- **Codes by e-mail:** a step `{"action": "mail-code", "selector": ..., "from": ..., "subject":
  ...}` types a code the site sends by e-mail. The job waits (`"wait"`: 180 s by default, 10 to
  600) for a message of that sender and subject (patterns, empty: any) that came into the
  account's **Mailbox for codes** after the step began (with a minute's grace: the click before
  it sent the message while its page settled), newest first, and types its code: the step's
  `regex` (its group `code`, else its first group), else the first number of 6 to 8 digits, in
  the subject, the text or the HTML's text. Read-only (the folder selected read-only,
  `BODY.PEEK`): nothing is marked; the code is never logged.
- **Codes from the phone:** a step `{"action": "ask-code", "selector": "#sms", "label": "the
  bank's SMS"}` asks you for a code Harvester cannot read itself (an SMS, a code read out by a
  call, an authenticator app whose secret the job does not have). The run waits for the field,
  then the job shows **Needs you** with a field **Enter the code from the bank's SMS** on the jobs
  page, and you get a notification; the code you type there (**Send**) goes into the field, and
  the run goes on. It waits `"wait"` seconds (600 by default, 30 to 1800): then the run fails
  with `nobody entered the code from the bank's SMS within 10 min`, and **Stop** ends the wait
  at once. Only the job's own person can send it (`POST /api/jobs/<id>/code`, while the run
  asks); the code goes from that request to the field and is never logged or kept. Like a
  one-time code's fill it belongs to the sign-in, which a kept session skips. An optional one
  asks only when its field shows within 5 seconds (a site that trusts the browser since the last
  time). A weekly recipe test has nobody to ask: it ends there as on a page asking for a person.
- **Approvals in an app:** a step `{"action": "approve", "until": {"selector": "#accounts"},
  "label": "Confirm in the bank's app"}` waits for you to approve the sign-in on your phone (a
  bank's app, a push of a sign-in service): the job shows **Needs you** with the label, you get a
  notification, and the run goes on once the page shows `until`: an element (`selector`), an
  address matching a pattern (`url`), or both. Its wait, Stop and the end of its time are a
  code's; a page that shows `until` already (the site trusts the browser) asks nothing.
- **Handing over to you:** a step `{"action": "handover", "label": "Sign in with your passkey"}`
  is for what only you can do in the page itself (a passkey, a check no code or app answers):
  the run stops there as on a page asking for a person, with **Needs you**, a notification and
  the browser's session as it was, and **Continue in the browser** opens that page in the job's
  browser; you do it, **Done** keeps the session and runs the job, whose kept session skips the
  sign-in and the handover. Its optional `until` (as an approval's) skips it when the page shows
  it already. A recipe with a handover needs its listing's address (`start`). Approvals and
  handovers end the sign-in, which a kept session skips; they are never optional, and act on the
  page, not in a frame. A passkey of a security key or the phone's own (Bluetooth) cannot reach
  the server's browser: a site that offers a code or an app instead works better.

## The recorder

- **Recorder** (`ex_app/lib/harvester/browser/`): a headless Chromium in the app, shown on the
  page and driven from it over a WebSocket. Sign in and go to the listing (recorded as steps),
  browse without recording, then pick the links to follow and the file links: the app proposes
  a pattern with named groups for each (`patterns.propose`), outlines what it matches in the
  page (solid) and what it leaves out (dashed), lists examples with their values, and proposes
  a file name and tags. A proposal leaves out what changes from visit to visit: a fragment
  (`#page=2`), a token's parameters (above) and tracking ones (`utm_*`, `;jsessionid=`); the
  pattern takes any or none of them. It reads `Report%202024.pdf` as `Report%20` and the year
  2024. Links that share a generic name (`download.php?id=N`) are named after their texts
  (`{text}`), or their groups (`{id}`) when the texts are the same, and the recorder offers
  `{disposition}`, the server's name for the file. A pick's pattern is **Address must match**
  (**Text must match** for buttons and other elements picked by their text, **File's address must
  match** for a JSON listing's items), with a line under it: a part written `(?P<name>…)`
  becomes `{name}` for file names and tags. Edit a pattern and the outlines follow, as
  Python reads it: JavaScript's RegExp outlines with Python's syntax translated (`(?P<n>`,
  `(?P=n)`, a leading `(?i)`), and with Python's own matches where it cannot (`(?x)`, `(?i:…)`,
  atomic groups). Passwords are never recorded: the job fills in its account. The **Steps**
  list edits the steps: **↑** and **↓** move one, **✕** removes one, a fill fills in a value of
  its own (edited there), the account's user name, password or the current one-time code, a
  list's choice can be edited, a step's wait dropped (**wait for the network instead**), and its
  pause and retries set under **pause, retry** (while recording too, the last step's). A
  recipe with steps opens in **Browse**; **Record steps** then asks where the new ones go: after
  a step (the last, unless chosen), keeping the later ones (**Append**), instead of them
  (**Replace from there**), or instead of all (**Replace all**). A fill with a value of its own
  in what looks like a password's field (`#pw`, `[type=password]`, a name with `pass` or `pwd`),
  from an earlier recording, is pointed out in the job's form, in the recorder and in the app's
  log when the job is saved, by its step and field, never its value. **Back**, **Forward**,
  **Reload** and the address field's **Go** are buttons (Tab and Enter reach them), here and in
  **Continue in the browser**. They
  are steps only while recording: an address typed, Back and Forward become a step "goto" to the
  page arrived at (a job's browser has no history to go back in), Reload none; browsing and
  picking record nothing. Every pick (each level of links to follow, the file links, the next
  page) has the same controls: its element (a selector, its alternatives listed) and pattern to
  edit (a selector edited drops its alternatives), **Pick again**
  and **Remove** (a removed level's later levels move up); **Undo pick** takes back the last
  change of the picks; **Clear picks** offers **Undo** for a while. **Cancel** asks before it
  drops changes to the recipe. The recorder starts with the form's recipe, so its picks can be
  changed there. Elements without an address (a button, a link to `javascript:` or `#`, a row or
  card a script opens: the outermost element under the hand cursor) picked as file links or as links
  to follow make a pick that is clicked (`"click": true`): its pattern is proposed on their texts,
  their common words around a value `label` (`^Invoice\ (?P<label>.+)`, else `.`, any text), its
  examples are their texts, the file links' name is `{disposition}`, and the panel says that the
  job clicks them in the browser; **Click in the browser** switches a pick between the two (its
  pattern proposed anew from the page). Below a level that is clicked, a page at another address
  than the one it was picked on is its entry's (its file links are picked there); a dialog or
  panel on the listing's own address is not, so pick the file links in it, not another level.
  **Test the recipe** clicks such levels as a run does; it lists file links that are clicked by
  their text (`(clicked: “Get A”)`) without clicking them, and as the job runs it probes none.
  **Save the pages as** (the file links' pick: *Files*, *PDF*, *HTML*, *Markdown*) saves the
  pages they lead to instead of downloading them (`"save"`) and proposes `{title}` as the file
  name; **Test the recipe** lists those pages (`(the page saved as PDF)`) and a recipe's
  `capture` (`(its files of the types image/*)`) without opening them, and probes none. A picture
  picked as a file link is taken at its full size, its examples show that address.
  Picking a number of a numbered pagination as the next page proposes numbered pages, showing
  this page's number and the next one's (**Use the picked link alone** switches back).
  **Add step: scroll to load more** (while recording; in another mode the buttons are off and
  say *Choose Record steps to add steps*) adds that step and scrolls the page.
  **Add step: wait for your approval** (while recording; once you approved the sign-in in your app
  and the site went on) adds an approval where the recording is, until the page shows the address it
  is at now (a click before it waits no longer for that address); **Add step: hand over to you**
  (before what only you can do in the page) adds a handover. In the Steps list each shows what it
  asks (its label), an approval its wait (minutes), and what the page shows once you are through: an
  address's pattern (**this page’s address** takes the page's) and an element (**Pick an element**,
  then a click on it in the page, a list of accounts say: the recorder goes back to the mode
  before), both an approval's to go on, a handover's optional (to skip it); an approval keeps one of
  the two.
  **Pick a value** (with each pick of links), then a click on a text near one of its links (a
  date in its row, a title in its card), adds a value: where it is from the link, and a type and
  pattern proposed from what it reads beside every link (a date's form recognised); the examples
  show the values, and their names, types and patterns can be changed. **Pick tags** beside it
  takes a click on one tag in a link's row or card: the tags alike in each card become a list,
  `tags`, a tag per entry in the job's Tags (`{tags}`). Values and tags work on a level that is
  clicked too (cards or buttons without an address). A level to follow has **Pick a value on
  its pages** and **Pick tags on its pages** too: on a page one of its links opens (follow one in
  Browse), a click on a text makes a value of that page (an author, a date), a click on one tag
  chip outlines it and those like it and makes them a list, as the file links are picked. Under
  the level, **Values of the pages it opened** lists each page opened since, with its values
  (`page_title`, `site_name`, … and those picked), and *Test the recipe* shows each file link's
  values. For example, a gallery whose posts show their tags as chips: level 1 the posts' links,
  on a post **Pick tags on its pages** and a click on the chip *sky*, the file links the post's
  image; with Tags `{tags}, {site_name}`, the image of a post tagged *sky (123)*, *#sea* gets
  the Nextcloud tags `sky`, `sea` and the site's name. **Network** lists the
  page's answers in JSON to its XHR and fetch() requests, GET and POST (address, size; a POST's
  body in a few words: a GraphQL operation's name); **Preview** shows one, indented (its first
  20 000 characters; one larger than 2 MB is not kept, and of the last 30 answers only the
  newest 8 MB together: an older one's Preview says it is no longer kept); **Use as the file
  links** makes one the
  JSON listing, its items, fields, date and page parameter proposed from the answer, to check and
  change: a POST's body (editable), a page counter in the body or a cursor the answer gives, and
  the headers with where each token is read from (the cookie or `<meta>` whose value it is); a
  token found nowhere is named, and left out. In the Steps list a code typed into a field offers
  **code from e-mail?** (its sender and subject), which makes it the step above, and **code
  from the phone?** (where it comes from, *SMS code* without), which makes it the step
  `ask-code`; the recipe's test then asks for the code below the Steps. A choice in
  a list (a step `select`) offers **Repeat for each option**, which makes it the step `each`:
  its **Values** (empty: every option, else a list separated by commas) and **Only options
  matching** (a pattern on their texts) can be changed there. The window's
  size the steps were recorded and the links picked in is the recipe's `"viewport"`; the job's
  browser takes it (1280 × 800 without one).
  **Test the recipe** and **Test as the job runs** are in the recorder's toolbar, beside Done; a
  test's result starts with its outcome in one line (*OK: 12 file links found.*, *Failed: 2
  problems, listed below.*, *No file links found.*), coloured by it, and is scrolled into view
  (in a full window, the recipe's drawer opens). On a narrow window (up to 800 pixels) the
  recorder's screen is above its steps, at the full width, and the toolbar wraps, keeping Done
  and Cancel together.
  **Test the recipe** runs it as a job would (the site source's own walk, `Site.survey`, in a
  browser context of its own with the recorder's session, shown on the screen; nothing recorded,
  nothing downloaded) and lists the pages it read with the links matched, the first 20 file
  links with the names the job's *File name* gives them, and the problems: a step that failed
  (with the page it was on), a selector that matched nothing, a pattern none matched. It reads
  at most 30 listing pages and three minutes; **Stop the test** ends it, and its context closes.
  A recipe with choices shows the choices it goes through, and each page the choice it was read
  for.
  Meanwhile the Steps list follows it: the step playing is outlined (`▶ playing`, `attempt 2 of
  3`, `⏸ pausing 4 s` counting down), each step done marked `✓ passed`, `– skipped (optional)`,
  `✗ failed` or `↷ not played (signed in)` (the recorder's session skips the sign-in). A failed
  step stays outlined; a click on it opens its **pause, retry** to give it time or tries.
  **Test as the job runs** (a saved job) is the honest one: a new browser context at the
  recipe's window, without the recorder's session, signed in by the steps with the job's stored
  account (its one-time code, its mailbox for codes, its cookies; the app reads it, the page never
  has it), so a sign-in that only the recorder's session got past fails here as in a run; with
  the form's file types and file names (their extension); and the first 64 KB of the first file
  fetched, to tell a file of the job's types from a web page (a sign-in page, say).
  A recipe without steps is fetched over HTTP by the job: the test says so. **⛶ Full window** gives
  the browser the whole screen (the browser's full screen, above Nextcloud's header; Esc leaves it):
  it takes the screen's size, pages lay out for it, the controls float over it and the recipe is in
  a drawer. When the browser cannot start, the page says why instead of showing an empty screen. The
  screen takes the cursor the page shows under the mouse (a crosshair while picking); the wheel's
  movement goes to the browser once a frame, in pixels. While the screen has the keyboard every
  key goes to the site, Tab and Escape too (*Keys go to the site; press Esc twice to leave*):
  Escape twice within a second leaves it for the page's next control.
- **Cookies** (`browser/jar.py`): both browser views (the recorder, **Continue in the browser**)
  have a **Cookies** panel with the browser's cookies, grouped by domain: this site's (those the
  page gets) or all, with path, expiry ("session" without one), Secure, HttpOnly and SameSite.
  Values stay hidden (`•••• (8)`, their length) until **Show**: they are often the sign-in
  itself, and the WebSocket carries one only when asked to show or export it; none is logged.
  **Edit** changes a cookie's value (left empty: unchanged), name, path, expiry or flags,
  **Delete** removes one, **Delete all** a domain's, **Add** one (the page's host, `/`, Secure).
  A change is the browser's at once. The app checks each: a name and value without control
  characters (nor `;`, `,`; a name without `=` or spaces), name and value 4 kB at most, a path
  from `/`, an expiry at most 400 days ahead, SameSite None only with Secure, and a domain of the
  sites the browser is at or has cookies of (one of them, a parent that is no public suffix, or a
  subdomain): no cookies for other sites. The public suffixes (`com`, `co.uk`, `github.io`) are
  the list of the `publicsuffixlist` package, pinned in `requirements.txt` and never fetched.
  **Into the account** writes the shown cookies as a
  cookies.txt into the job's *Cookies* account field: in the recorder the form's field, stored
  with the job's Save; in the job's browser after the person confirms (a new account forgets
  the kept session). **Use for this job** (the job's browser) keeps the browser's session for
  the job's next run, as Done does, but the browser stays open and no run starts.
- **Which address sites see:** the recorder shows it under its address bar ("Sites see
  203.0.113.10 (DE), through the home connection", or "directly, from the server"), and a run
  through the proxy starts its log with it. Both ask Cloudflare's `cdn-cgi/trace` through the
  same connection the pages and downloads use, so it is the proxy's address only when the proxy
  is really used.

## Recipes as files

- **Recipes as files** (`ex_app/lib/harvester/recipe_file.py`): **Export recipe** in a job's form
  downloads `<name>.harvester.json`: `{"format": "harvester-recipe", "version": 1}` with the
  job's name, source, schedule (`""`: on demand), one-time, tag templates and options (a website's
  recipe as an object), checked as *Save* checks the form. Never in it: the account (passwords,
  tokens, cookies, rclone's configuration; a step that fills in the account loses any value), the
  kept session, the folder and the time zone. **Import a recipe** on the *New job* page reads such
  a file (256 KB at most): its schema (every field known and of its kind and size, the format's
  version, a known source, only the source's options), then the checks a saved job passes; the
  form opens filled in, without a folder, to choose the folder and the account; nothing is saved
  until *Save*. Nothing in a file runs. **Save as template** keeps the form's job as such a file,
  the person's own (50 at most, in the app's database): *Your templates* on the *New job* page
  lists them, each to use (checked as an import) or **Remove**.

## When a site changes or asks for a person

- **The site changed** (`ex_app/lib/harvester/watch.py`): each run of a website job counts, per
  level of its recipe (the listing, each level of links to follow, the file links), the pages read,
  the links its selector found and those its pattern matched, and keeps that summary (the last
  five good runs', and five of the others). When a level that found links in the good runs before
  (with the same selector) finds none now, or its links no longer match its pattern, the run ends
  **Changed** (neither OK nor failed): the job list says which level and how many it found before
  (*level 1 found nothing (it found 12 before)*), the progress log adds its selector and the first
  page without a match, with **Show what the browser saw** of that page, and the person is told
  once, until a run is OK again. A listing that never found anything is no change, nor are a page
  asking for a person, a refused sign-in or an on-demand job's fetch (another page). Another
  recipe forgets the summaries. A changed job's row offers **Test the recipe**
  (`POST /api/jobs/<id>/test`): the recipe's test (`Site.survey`, nothing downloaded) as a job's
  turn, in the queue as a run (a runner, its site, a browser), its pages and problems in the
  progress log, judged as a run; a test that finds the site as before ends the warning. A test
  is no run: the schedule counts from the last run. **Test the recipe weekly** (a website job's
  option, off by default) tests it so on Sundays, at an hour of the job's own (counted from when
  it is turned on); a run asked for meanwhile takes the test's place.
- **Sessions and challenges:** a job keeps its browser session (cookies, local storage; encrypted in
  Nextcloud, like its account) and replays the sign-in only when the listing shows a sign-in (a
  password or user name field, or a sign-in's address). The sign-in is the steps up to the last fill
  of a credential or a code from the phone and the click or key that sends it, or up to an approval
  or a handover; the steps after it (a tab, *Show all*, a filter, scrolling) lead to the listing
  and run every time. When the kept session does not reach
  the listing (a step after the sign-in fails, or the start page has none of the recipe's links: a
  username-first or single sign-on page taken for the listing), the run signs in once anew from no
  session, in a browser of its own, and keeps the new session; if that fails too, the old one is
  forgotten. A recipe with other steps or another site to start at forgets it when saved (other
  links or patterns do not: it may be a person's answer to a challenge). A web page that comes
  instead of a file after files came (the session ended in the middle of the run) signs in anew
  once, and the file is asked for again. When a site asks for a person instead (reCAPTCHA, hCaptcha,
  Cloudflare, "verify you are human") the run stops, the job shows **Needs you** and its user gets a
  notification; scheduled runs wait (a recipe's step `handover` stops so too). **Continue in the
  browser** opens the recorder's browser with
  the job's session at that page: the person answers it, **Done** keeps the session and runs the
  job. Harvester never answers a challenge itself. When a step fails or a page asks for a person,
  the job keeps what its browser showed (a JPEG of the window, at most 400 KB, with the page's
  address and title; in the app's database, the newest per job, deleted with the job): its line in
  the progress log gets **Show what the browser saw** (`GET /api/jobs/<id>/shot`, the job's owner
  only), and from there **Open in the browser** opens the job's browser with its session at that
  page. A failed step's line names its element when it has no text (`step 2 (click
  a.overlay-b:nth-of-type(6)) failed`). A new value for any of the job's account forgets its kept
  session (the cookies, a refresh token the provider replaced): those are the old account's, and
  would be used instead.

## Runs

- **Downloads:** a pause between files (counted from the end of the site's last answer: saving
  the file into Nextcloud is part of it), and one of a second between listing pages; waits when
  the site asks (429 or 503 with `Retry-After`, for listing pages too, or a wait pattern on the
  URL it redirects to, like heise's `wait_sec=`) and three retries of a broken transfer, each
  a line in the log (*… asks to wait 60 s*, *…: the connection failed, trying again in 10 s*); the
  listing a file is linked from as `Referer`, and the browser's language (`Accept-Language`). A
  web page instead of a file is a sign-in (*signed out?*), or else a page standing in for the
  file (*Your download starts...*), whose meta refresh, or its one link that reads like the
  download (its text, a `download` attribute, a file's extension), is followed once; any other
  page says that the download URL gives a page (a level of links short, or another Download
  URL). Expected file types
  (`pdf`, `zip`, `image`, ..., several separated by commas), a smallest and a largest size. A
  megabyte is 1000 × 1000 bytes everywhere (the largest file's MB, the form, the progress log),
  so 4096 MB is the 4.1 GB the form shows. A file of another type or over the largest size is
  the same next run: it is skipped with a line in the log (*skipped: not of the job's file types,
  or too large*) and not tried again, until the job's types or sizes change. A network failure,
  an error page, a too small answer or a 401 or 403 for one file fail that file, which is tried
  again next run; only when every file of a run (two at least) is refused is it the account's
  trouble (*Sign-in refused*).
  Files go to Nextcloud in chunks of nc_py_api's first kind: its second numbers the first chunk 0,
  which Nextcloud refuses where the storage takes multipart uploads (S3), so every file over 5 MB
  failed with 400.
- **Changed tags:** a job remembers each file it saved, with its ID and the tags it gave it.
  When the job's tags change, a pass right away (no run, the schedule stays) brings them to
  those files: the missing ones added, those the job gave and has no more taken off; tags their
  people added stay, a file deleted since is left. Files saved before 0.8.1, which it did not
  remember so, are found by listing the site once without downloads and looking for each in the
  folder. Its progress log shows the pass. A pass is kept in the database until it goes
  through: one stopped, failed or cut short by a restart of the app comes again (queued when
  the app starts, else at the job's next turn, before its run). A **Run now** asked for before
  the tags changed still runs, after the pass.
- **Repeat runs:** a job remembers what it downloaded; a file already in the folder is tagged and
  not downloaded again. At most `max_items` files per run (`-1`: no limit), the rest comes next
  time; a run ends after two hours in any case. One file that fails does not stop the others (it is
  tried again next run), five failures without a success do; a file whose name cannot be made
  (`{year}` of a release without a date) fails alone, naming the missing value. Two files of one
  name (two invoices of one day, links all called "Download") get two names: a name taken by a file
  the job saved for another item gets "(2)", "(3)", ... after a space before the extension
  (`Rechnung (2).pdf`); a file the job has no record of (put there by hand) is adopted. Once a run
  went through the whole site, a listing of known files ends the next runs (*Stop at known files*):
  of a level's links to follow, the first known one ends it when the level's last is known too; when
  the last has new files the level lists its newest last, and is followed from the end back to a
  known one. A listing over several pages is taken to start with its newest page: for one whose
  first page is its oldest, turn the option off. Only a change of what is listed (the source, a
  recipe, an address, a folder, patterns, the pages or entries read) starts over with a complete
  pass; files per run, file names, tags or the schedule do not. The progress log names each page
  of file links with what it matched (*page 2 (…): 12 of 40 links match, 3 new*; 20 a run, the
  rest not named) and why a listing ended: only known files (*Stop at known files*), or *Pages*
  with a next page still there (*Read 10 pages (Pages): older pages are not read this run*). A
  level's wait for its links (*waiting for … to show*) is said once a run.
- **Duplicates:** a job keeps the SHA-256 of each file it saves (`versions.py`, in its
  database), from this version on. A file whose content is that of a file the job saved from
  another address (the same PDF behind two links, a placeholder image) is not saved again: the log
  says *A duplicate of …, not saved again*, the run's outcome counts the duplicates, and its
  address counts as fetched.
- **Versions** (*Check known files for changes*, website and feed jobs; on for new jobs, off for
  jobs saved before it existed, until switched on): each run asks the addresses of the files the
  job saved again, each at most once in 20 hours. Over HTTP (the guarded client, also the
  browser's file links that have an address) only whether the file changed: with the `ETag` and
  `Last-Modified` it came with (`If-None-Match`, `If-Modified-Since`), a `304 Not Modified` costs
  no download. A site that gives neither, and a file a click downloads, is downloaded and its
  hash compared. A file that changed is saved over its own, at the same path: Nextcloud keeps
  the one before among the file's **versions** (*Versions* in the file's details, as its versions
  app keeps them, and expires them as it does any), so the folder holds no second name for it;
  the log says *Changed: … saved over as its new version*, the outcome counts the changed and
  the unchanged ones. A file its person moved gets no new version where it is now; one deleted
  comes back as a new file with *Download deleted files again* (below), else stays away; one
  saved before this version takes what its address gives at its first check as the measure (no
  change found then). A known file that fails its check (gone from the site) fails nothing, a
  line in the log says so. With the option a run goes through the whole site (known files do not
  end it), and the known files' checks do not count against *Files per run*. Pages a job saves
  (as PDF, HTML or Markdown) and files it captures from pages are never checked: a page saved
  anew differs each time.
- **Deleted files** (*Download deleted files again*, every job; on, also for the jobs saved
  before it existed; `deleted.py`): before a run skips a file it saved already, it asks
  Nextcloud whether the file is still there, by the file's ID. One deleted, or in the trash, is
  downloaded again into the job's folder, as a new one, and the log says *Deleted in Nextcloud,
  downloaded again: …*; one moved or renamed counts as there and is not downloaded again. Only
  the files the listing finds again are asked for (with *Stop at known files*, the known ones up
  to where the listing ends), those of a listing's page at once: one WebDAV `SEARCH` by their IDs
  per 100 files at most, each file once a run. A file the job has no ID of (one a pass for its
  tags did not find) is looked for at the path it was saved at, and its ID kept when it is there.
  When Nextcloud cannot be asked (an error), the files count as there, nothing is downloaded
  blindly, and a line in the log says so. A deleted file's record of its content goes with it,
  and the duplicates' that named it, so that its download anew is no duplicate of itself; a known
  file due for its check of changes that is gone is downloaded anew too. Pages a job saves are
  files as any. An unpacked ZIP counts as there while its archive or its folder is: a few of its
  files deleted bring nothing back. Not asked for: a duplicate (it has no file of its own), the
  files captured from a page and a mail's attachments once their page or message is done (it is
  not opened again), and files saved before 0.8.1 that the job has no record of. Off: a file
  once saved is never downloaded again.
- **Unpacking ZIP files** (*Unpack ZIP files*, every job; off by default; `unpack.py`): a downloaded
  file whose name ends with `.zip` and that is a ZIP file has its files put into a folder of its
  name beside it (`Rechnungen.zip`: `Rechnungen/`, its folders kept), each with the job's tags.
  *Keep the ZIP files* (on by default) keeps the archive beside the folder: it is what the site
  gave, and what a check for changes compares; off, only its files are saved, the folder standing
  for the archive (it gets the job's tags too). A folder of that name that is there already gives
  the archive a numbered name (`Rechnungen (2).zip`, `Rechnungen (2)/`). A changed archive (*Check
  known files for changes*) is unpacked again into its folder, each file saved over its own (a
  version in Nextcloud); files no longer in it stay. An archive is unpacked only when nothing in it
  is suspect, else it is saved as it is and the log says why (*… is not unpacked: …*): a path out of
  its folder (`..`) or an absolute one (`/…`, `C:\…`), a symbolic link, an encrypted file, two files
  of one name (also differing only in case) or a file named as a folder, a name with control
  characters, more than 1000 files, more than the job's *Largest file* unpacked in all, or a file
  (or the whole archive) unpacking to more than 100 times its packed size (a zip bomb); the bytes
  unpacked are counted as they come, so an archive that says less than it holds is caught too. The
  files never touch the server's disk by their names (numbered scratch files, then Nextcloud).
  Hidden files (`.DS_Store`, `__MACOSX/`) are left out, the characters Windows refuses in a name
  (`:*?"<>|`) become `_`, archives in the archive stay archives (no nested unpacking), and other
  files that are ZIPs inside (`.epub`, `.docx`, `.jar`) stay files. Neither are the job's file types
  applied to the unpacked files. `.tar.gz` and other archives are not unpacked.
- **Runs that meet trouble:** a link's address is known without what changes from visit to
  visit (`patterns.VOLATILE`: a session in the path or query, `;jsessionid=`, `PHPSESSID`, and
  `sid` where its value is a session's, long and of letters and digits: `getfile.php?sid=123`
  names the file and stays; a presigned address's signature and expiry, S3's `X-Amz-*`, Google's
  `X-Goog-*`, CloudFront's `Expires`, `Signature`, `Key-Pair-Id`, Azure's `sig` with its `st`
  and `se`; a sign-in's `access_token`; a private feed's `token-time`, `token-hash`; trackers,
  `utm_*`, `fbclid`, `gclid`; the fragment, but a single-page app's route, `#/…` or `#!…`), so
  those make no new files, a feed's episodes neither; a key recorded before still counts. Links
  whose addresses are the same without those (a script's `?sessionid=…` alone telling them
  apart) are other files where the recipe's key tells them apart (`"key": "{text}"`); two links
  of one key are one file. A gallery post's files are told apart by their number, else by their
  addresses. A page below the listing that is
  gone or refused (404, 500, 403) is read as empty, the listing itself failing the run (401 and
  403: *Sign-in refused*). Such a page, or one that shows a sign-in or ended up at another
  address, is a line in the log, and the run does not count as a complete pass (known files do
  not end the next runs before it went through). A next page read already at its level (a last
  page linking to itself, or back to the first) ends its listing, with a line in the log. A link
  shown on another listing's page whose values disagree with the levels above it (each year's
  page showing the newest issue) is taken on its own listing, with its own values. After files
  came, ten failures in a row end the run; the rest comes next run. A listing that breaks after
  files came fails the run all the same, its reason saying what it did first (*3 downloaded; then
  the listing failed: …*).
- **Pause and stop:** while a job runs, **Run now** becomes **Pause** (then **Resume**) and
  **Stop**. Both act before the next file: a paused run waits (its time does not count against
  the two hours; after six hours unresumed it stops), a stopped one ends and keeps what it saved,
  and its next run goes on from there; a stop also ends a wait (a retry, the site asking to wait)
  and a download in progress at once (its chunks, yt-dlp's, gallery-dl's and rclone's: a helper
  program is killed), and the file it was at comes next run.
