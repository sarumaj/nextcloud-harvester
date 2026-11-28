# SPDX-License-Identifier: AGPL-3.0-or-later
"""Email attachments: the files attached to the messages of an IMAP mailbox, e.g. a supplier's invoices,
or the files their bodies link to (maillinks.py), or both (the job's Fetch).

The mailbox is only read: the folder is selected read-only and the messages are fetched with
BODY.PEEK, so nothing is marked as read. A message's attachments are told apart by its Message-ID
(or, without one, the folder's UIDVALIDITY and the message's UID), their position and file name;
its linked files by the same and the link's address.

A run asks the server for few things: a sender that is a plain address or domain is searched for
by the server, the headers come a hundred messages at a time, and a message whose attachments
were all handled (or that is not the job's) is remembered and not read again, until the job's
filters change.

A folder the mailbox does not have fails the run with the folders it has, the closest first
(MissingFolder). The progress log says what the search found (a warning naming the patterns when
new messages came but none of the sender and subject) and names each message of the sender and subject
(up to TOLD a run) with what the job takes from it, or why nothing. A linked file whose site
cannot be reached is one link's trouble, not the run's: put off to the next runs, given up after
LINK_TRIES (put_off).

The same access reads a code a website sends by e-mail for its sign-in (code_from_mail, the site
source's step "mail-code"): read-only too, and the code is never logged.
"""

import base64
import dataclasses
import datetime
import email
import email.policy
import email.utils
import imaplib
import posixpath
import re
import ssl
import time
from collections.abc import Callable, Iterator
from email.message import EmailMessage
from typing import Any, BinaryIO, ClassVar

from bs4 import BeautifulSoup

from .. import browser, patterns
from ..l10n import Said, listed, said, said_n
from . import download, maillinks
from .mailfolders import FOLDERS_SAID, MissingFolder, closest_folders, listed_folders
from .base import MARK, AuthError, Item, Option, Postponed, Refused, Source, SourceError, pattern_search

# Month names IMAP's SINCE expects, whatever the locale.
MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
UNSAFE = re.compile(r"[\\/:*?\"<>|\s]+")
# The headers a listing reads, with the message's size, for this many messages at a time.
HEADERS = "(UID RFC822.SIZE BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE MESSAGE-ID)])"
BATCH = 100
# The mark of a message done with: MARK, then the folder, UIDVALIDITY and UID.
DONE = MARK + "mail:"
# A sender pattern the server can search for (an address or a domain, dots escaped or not).
PLAIN_SENDER = re.compile(r"[A-Za-z0-9._+-]*@?[A-Za-z0-9.-]+")
# The messages of the sender and subject asked for that a run names in its progress log, each
# with what the job takes from it; the others are only counted (a first run of a full mailbox).
TOLD = 50
# The runs a linked file whose site did not answer (a name that does not resolve, a connection
# that fails, an error 5xx) is tried in, before it is given up (skipped for good); the mark of
# each failed try: TRIED, the try's number and the link's key.
LINK_TRIES = 3
TRIED = MARK + "mail-link-tried:"


# What a job takes from the messages: their attachments, the files their links lead to, or both.
FETCHES = ("attachments", "links", "both")


# How a job signs in: a password, or OAuth2's XOAUTH2 with a refresh token at a provider.
AUTHS = ("password", "oauth2-google", "oauth2-microsoft", "oauth2")
OAUTH_TOKEN_URLS = {
    "oauth2-google": "https://oauth2.googleapis.com/token",
    "oauth2-microsoft": "https://login.microsoftonline.com/common/oauth2/v2.0/token",
}


def plain_login(text: str) -> bool:
    """Whether imaplib's LOGIN can send it: ASCII without spaces or quotes."""
    return text.isascii() and not any(char in text for char in ' "\\\t')


def utf7_imap(name: str) -> str:
    """A folder name in IMAP's modified UTF-7 (RFC 3501 5.1.3), e.g. Entwürfe as Entw&APw-rfe."""
    out, pending = [], []

    def flush() -> None:
        if pending:
            encoded = base64.b64encode("".join(pending).encode("utf-16-be")).decode().rstrip("=")
            out.append("&" + encoded.replace("/", ",") + "-")
            pending.clear()

    for char in name:
        if 0x20 <= ord(char) <= 0x7E:
            flush()
            out.append("&-" if char == "&" else char)
        else:
            pending.append(char)
    flush()
    return "".join(out)


def connect_tls(host: str, port: int) -> Any:
    """An IMAP connection over TLS, with the certificate checked."""
    return imaplib.IMAP4_SSL(host, port, ssl_context=ssl.create_default_context(), timeout=60)


def safe(text: str, limit: int = 100) -> str:
    """The text as a part of a file name."""
    return UNSAFE.sub(" ", text or "").strip()[:limit]


def uid_set(uids: list[bytes]) -> str:
    """The UIDs as an IMAP set, runs as ranges: 1:3,7."""
    numbers = sorted({int(uid) for uid in uids})
    parts: list[str] = []
    for number in numbers:
        if parts and parts[-1].split(":")[-1] == str(number - 1):
            parts[-1] = f"{parts[-1].split(':')[0]}:{number}"
        else:
            parts.append(str(number))
    return ",".join(parts)


def fetched_headers(data: list) -> dict[bytes, tuple[int, bytes]]:
    """The size and header of each message of a FETCH of HEADERS, by UID (wherever the server
    puts UID and RFC822.SIZE: before the header's literal or after it)."""
    found = {}
    for index, part in enumerate(data or []):
        if not (isinstance(part, tuple) and len(part) > 1):
            continue
        after = data[index + 1] if index + 1 < len(data) and isinstance(data[index + 1], bytes) else b""
        text = part[0] + b" " + after
        uid, size = re.search(rb"UID (\d+)", text), re.search(rb"RFC822\.SIZE (\d+)", text)
        if uid:
            found[uid.group(1)] = (int(size.group(1)) if size else 0, part[1])
    return found


def fetched_bytes(data: list) -> bytes:
    """The literal of an IMAP FETCH answer (the message or its header)."""
    for part in data or []:
        if isinstance(part, tuple) and len(part) > 1:
            return part[1]
    return b""


class Mail(Source):  # pylint: disable=too-many-public-methods
    """Attachments of an IMAP mailbox."""

    name = "mail"
    title = "Email attachments"
    description = (
        "Attachments of the messages in a mailbox (IMAP), or the files they link to, e.g. invoices from a sender; "
        "read-only."
    )
    credentials = ("username", "password", "client_id", "client_secret", "refresh_token")
    credential_help = {
        "username": ("Username", "The mailbox's login, usually its address."),
        "password": ("Password", "For Sign-in: password (an app password where the provider has them, e.g. Gmail)."),
        "client_id": ("OAuth client ID", "For Sign-in: OAuth2: the OAuth app's client ID."),
        "client_secret": ("OAuth client secret", "For Sign-in: OAuth2: its secret (empty for a public client)."),
        "refresh_token": ("OAuth refresh token", "For Sign-in: OAuth2: a refresh token with the mail scope."),
    }
    options = {
        "fetch": Option(
            "Fetch",
            "attachments",
            "What the job takes from the messages of the sender and subject below: their attachments, the files "
            "their links lead to (“Download your invoice”), or both.",
            choices=FETCHES,
            labels=("Attachments", "Linked files", "Both"),
        ),
        "auth": Option(
            "Sign-in",
            "password",
            "password; or OAuth2 with a refresh token (Microsoft's mailboxes need it, Gmail's take it): "
            "oauth2-google, oauth2-microsoft, or oauth2 with the token endpoint below.",
            choices=AUTHS,
        ),
        "token_url": Option(
            "OAuth token endpoint",
            "",
            "For oauth2 only: the provider's token endpoint.",
            kind="url",
            placeholder="https://login.example.org/oauth2/token",
        ),
        "host": Option(
            "IMAP server", "", "e.g. mail.example.org (TLS on the port below).", placeholder="mail.example.org"
        ),
        "port": Option("Port", 993, "IMAP over TLS: 993.", minimum=1, maximum=65535),
        "folder": Option(
            "Folder",
            "INBOX",
            "The mailbox folder, e.g. INBOX or Invoices.",
            suggestions=("INBOX", "INBOX/Invoices", "INBOX.Invoices", "Archive", "Sent", "[Gmail]/All Mail"),
        ),
        "since_days": Option(
            "Days back",
            90,
            "Only messages of the last this many days (0: all).",
            minimum=0,
            suggestions=("30", "90", "365", "0"),
        ),
        "from_pattern": Option(
            "From",
            "",
            "Regular expression on the sender (name and address); empty: any.",
            kind="regex",
            placeholder="invoice@shop\\.example",
        ),
        "subject_pattern": Option(
            "Subject",
            "",
            "Regular expression on the subject; empty: any.",
            kind="regex",
            placeholder="Rechnung|Invoice",
            suggestions=("Invoice|Rechnung|Faktura", "Statement|Kontoauszug|Wyciąg", "Payslip|Gehaltsabrechnung"),
        ),
        "filename_pattern": Option(
            "Attachment names",
            ".*",
            "Regular expression on the attachment's file name.",
            kind="regex",
            placeholder="\\.pdf$",
            suggestions=(".*", "\\.pdf$", "\\.(pdf|xml)$", "\\.(jpe?g|png)$"),
            shown_when=("fetch", "attachments", "both"),
        ),
        "path": Option(
            "File name",
            "{year}/{date} {filename}",
            "Relative to the folder: {filename}, {stem}, {ext}, {date}, {year}, {month}, {day}, {from}, {sender}, "
            "{subject}.",
            kind="template",
            values=("from", "sender", "subject", "date", "year", "month", "day", "filename", "stem", "ext"),
            suggestions=("{year}/{date} {filename}", "{sender}/{year}/{date} {filename}", "{date} {subject}{ext}"),
        ),
        "link_pattern": Option(
            "Link address",
            "",
            "Regular expression on the link's address; empty: any (then the link text decides). The link address "
            f"or the link text (one at least) picks the links, at most {maillinks.MAX_LINKS} a message; never an "
            "unsubscribe link.",
            kind="regex",
            placeholder="shop\\.example/.*invoice",
            suggestions=("\\.pdf(\\?|$)", "/(download|invoice|rechnung|faktura)"),
            shown_when=("fetch", "links", "both"),
        ),
        "link_text_pattern": Option(
            "Link text",
            "",
            "Regular expression on the link's text (for an address in plain text: its line); empty: any.",
            kind="regex",
            placeholder="Download|Rechnung",
            suggestions=("Download|Herunterladen|Pobierz", "Invoice|Rechnung|Faktura", "PDF"),
            shown_when=("fetch", "links", "both"),
        ),
        "link_job": Option(
            "Pages to the on-demand job",
            0,
            "For links that open a web page (a portal's sign-in) instead of giving the file: the on-demand website "
            "job that signs in there and downloads it; None: such a link is only logged.",
            kind="job",
            minimum=0,
            group="links",
            shown_when=("fetch", "links", "both"),
        ),
        "file_type": download.DOWNLOAD_OPTIONS["file_type"],
        "min_size": download.DOWNLOAD_OPTIONS["min_size"],
        "max_size": download.DOWNLOAD_OPTIONS["max_size"],
    }
    # What tells the messages done with from the others.
    listing_options = (
        "host",
        "port",
        "folder",
        "from_pattern",
        "subject_pattern",
        "filename_pattern",
        "fetch",
        "link_pattern",
        "link_text_pattern",
        "file_type",
        "min_size",
        "max_size",
    )
    # The flag "links" (Also the files linked in the message): Fetch's forerunner (upgraded).
    retired = ("links",)
    # Opens the connection (host, port); a test replaces it with a fake server.
    connect: ClassVar[Callable[[str, int], Any]] = staticmethod(connect_tls)

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        problems = []
        host = str(self.settings["host"]).strip()
        if not host:
            problems.append("no IMAP server")
        elif not browser.allowed_host(host):
            problems.append(f"the IMAP server {host} may not be reached{browser.dns_refusal(host)}")
        try:
            port = int(self.settings["port"])
            if not 0 < port < 65536:
                raise ValueError
        except (TypeError, ValueError):
            problems.append(f"the port {self.settings['port']} is not a port")
        try:
            if int(self.settings["since_days"]) < 0:
                raise ValueError
        except (TypeError, ValueError):
            problems.append("the days back are not a number of days")
        for name in ("from_pattern", "subject_pattern", "filename_pattern", "link_pattern", "link_text_pattern"):
            try:
                re.compile(str(self.settings[name]))
            except re.error as error:
                problems.append(f"{self.options[name].title}: not a regular expression ({error})")
        problems += self.link_problems()
        problems += download.problems(self.settings)
        auth = str(self.settings["auth"])
        if auth not in AUTHS:
            problems.append(f"unknown sign-in {auth}")
        elif auth == "oauth2" and not browser.allowed_url(str(self.settings["token_url"]).strip()):
            problems.append("OAuth2 needs the provider's token endpoint (https://...)")
        if problems:
            raise SourceError("; ".join(problems))
        self.imap: Any = None
        self.refreshed = ""
        # The attachment the run is at (its key and content): only it is kept, the others of a
        # long listing are not held until the run ends.
        self.current: tuple[str, bytes] | None = None
        # The waits of the linked files' downloads (the executor's, which a stop ends).
        self.sleep: Callable[[float], None] = time.sleep
        # The failed tries of the listed links (by key, TRIED), for their fetch.
        self.tries: dict[str, int] = {}

    @classmethod
    def upgraded(cls, options: dict) -> dict:
        """A job saved before Fetch: its attachments, and the files linked in the messages too
        when its flag "links" (Fetch's forerunner) is on."""
        if "fetch" in options:
            return options
        linked = str(options.get("links", 0)).strip() in ("1", "True", "true")
        return options | {"fetch": "both" if linked else "attachments"}

    def attached(self) -> bool:
        """Whether the job takes the messages' attachments."""
        return self.settings["fetch"] in ("attachments", "both")

    def links(self) -> bool:
        """Whether the job takes the files linked in the messages."""
        return self.settings["fetch"] in ("links", "both")

    def link_problems(self) -> list[str]:
        """What is wrong with Fetch and the linked files' options."""
        problems = []
        if self.settings["fetch"] not in FETCHES:
            problems.append(f"Fetch is one of {', '.join(FETCHES)}, not {self.settings['fetch']}")
        if self.links() and not (str(self.settings["link_pattern"]) or str(self.settings["link_text_pattern"])):
            problems.append("the files linked in the message need a link address or link text to look for")
        try:
            if int(self.settings["link_job"] or 0) < 0:
                raise ValueError
        except (TypeError, ValueError):
            problems.append("the on-demand job for pages is not a job")
        return problems

    def open(self) -> Any:
        """Signs in and selects the folder, read-only."""
        try:
            self.imap = self.connect(str(self.settings["host"]).strip(), int(self.settings["port"]))
        except OSError as error:
            raise SourceError(f"cannot reach {self.settings['host']}: {error}") from error
        user, password = self.secrets.get("username", ""), self.secrets.get("password", "")
        try:
            if str(self.settings["auth"]).startswith("oauth2"):
                access = self.access_token()
                # XOAUTH2 (Google's and Microsoft's IMAP): the user and the bearer token.
                proof = f"user={user}\x01auth=Bearer {access}\x01\x01".encode()
                self.imap.authenticate("XOAUTH2", lambda _: proof)
            elif plain_login(user) and plain_login(password):
                self.imap.login(user, password)
            else:
                # imaplib's LOGIN sends ASCII only and does not quote the user: SASL PLAIN (UTF-8).
                credentials = f"\0{user}\0{password}".encode()
                self.imap.authenticate("PLAIN", lambda _: credentials)
        except imaplib.IMAP4.error as error:
            raise AuthError(f"the IMAP server refused the sign-in: {error}") from error
        folder = utf7_imap(str(self.settings["folder"])).replace("\\", "\\\\").replace('"', '\\"')
        status, _ = self.imap.select(f'"{folder}"', readonly=True)
        if status != "OK":
            raise self.missing_folder()
        return self.imap

    def missing_folder(self) -> MissingFolder:
        """The error of a folder the mailbox does not have, naming those it has (LIST), the
        closest to the job's first, FOLDERS_SAID of them."""
        wanted = str(self.settings["folder"])
        try:
            status, data = self.imap.list()
        except (imaplib.IMAP4.error, OSError):
            status, data = "NO", []
        folders = closest_folders(wanted, *listed_folders(data)) if status == "OK" else []
        if not folders:
            return MissingFolder(said("The mailbox has no folder “{folder}”.", folder=wanted), [])
        named = folders[:FOLDERS_SAID] + (["…"] if len(folders) > FOLDERS_SAID else [])
        return MissingFolder(
            said(
                "The mailbox has no folder “{folder}”. It has: {folders}", folder=wanted, folders=listed(named, "unit")
            ),
            folders,
        )

    def plain_sender(self) -> str:
        """The sender pattern as the server's search takes it, when it is a plain address or
        domain (invoice@shop\\.example); else "" (the pattern is applied to the headers only).
        The server's search, a substring regardless of case, only narrows what the pattern checks."""
        text = str(self.settings["from_pattern"]).replace("\\.", ".")
        return text if len(text) >= 3 and PLAIN_SENDER.fullmatch(text) else ""

    def search(self, imap: Any) -> list[bytes]:
        """The UIDs of the folder's messages in the time asked for (and of the sender, when the
        server can search for it), newest first."""
        days = int(self.settings["since_days"])
        criteria: list[str] = []
        if days:
            since = datetime.date.today() - datetime.timedelta(days=days)
            criteria = ["SINCE", f"{since.day:02d}-{MONTHS[since.month - 1]}-{since.year}"]
        if self.plain_sender():
            criteria += ["FROM", f'"{self.plain_sender()}"']
        criteria = criteria or ["ALL"]
        status, data = imap.uid("SEARCH", None, *criteria)
        if status != "OK":
            raise SourceError(f"the IMAP server could not search {self.settings['folder']}")
        # A server may answer OK with no line at all for no message.
        return list(reversed(((data[0] if data else None) or b"").split()))

    def matches(self, header: EmailMessage) -> bool:
        """Whether the message's sender and subject are those asked for."""
        sender = " ".join(email.utils.parseaddr(str(header.get("From", "")))).strip()
        subject = str(header.get("Subject", ""))
        return bool(
            pattern_search(str(self.settings["from_pattern"]), sender)
            and pattern_search(str(self.settings["subject_pattern"]), subject)
        )

    def items(self, seen: Callable[[str], bool]) -> Iterator[Item]:  # pylint: disable=too-many-locals
        imap = self.imap or self.open()
        _, validity = imap.response("UIDVALIDITY")
        validity = (validity[0] if validity and validity[0] else b"0").decode()
        largest = download.largest(self.settings)

        def done(uid: bytes) -> str:
            return f"{DONE}{self.settings['folder']}:{validity}:{uid.decode()}"

        # The messages done with are left out before anything of them is fetched.
        found = self.search(imap)
        fresh = [uid for uid in found if not seen(done(uid))]
        matching = self.matching_headers(imap, fresh, done)
        if fresh and not matching:
            self.report("warning", self.unmatched_line(len(fresh)))
        else:
            self.report("info", self.found_line(len(found), len(fresh), len(matching)))
        for number, (uid, size, header) in enumerate(matching):
            told = number < TOLD
            if number == TOLD:
                self.report(
                    "info",
                    said_n(
                        "%n more message from the sender and with the subject asked for, not listed one by one",
                        "%n more messages from the sender and with the subject asked for, not listed one by one",
                        len(matching) - TOLD,
                    ),
                )
            if size > largest:
                if told:
                    self.report("info", self.message_line(header, said("larger than the largest file, not read")))
                # Skipped (and so remembered as done) by the run, which says so in its log.
                yield Item(
                    key=done(uid),
                    path="",
                    url=self.address(uid.decode()),
                    problem=Refused(f"message {uid.decode()} is {size // download.MB} MB, more than the largest file"),
                )
                continue
            status, data = imap.uid("FETCH", uid, "(BODY.PEEK[])")
            if status != "OK":
                raise SourceError(f"the IMAP server could not give message {uid.decode()}")
            message = email.message_from_bytes(fetched_bytes(data), policy=email.policy.default)
            where = f"{validity}:{uid.decode()}"
            attached = self.wanted_attachments(message, where) if self.attached() else []  # type: ignore[arg-type]
            links = self.wanted_links(message, where, seen) if self.links() else []  # type: ignore[arg-type]
            if told:
                self.report("info", self.message_line(header, self.taken_line(len(attached), len(links))))
            keys: list[str] = []
            yield from self.attachments(message, where, attached, seen, keys)  # type: ignore[arg-type]
            yield from self.linked(message, where, links, seen, keys)  # type: ignore[arg-type]
            # Back here once the run took each of them (a run that ends before does not come
            # back): the message is done when every one is saved or skipped.
            if all(seen(key) for key in keys):
                self.remember(done(uid))

    def matching_headers(
        self, imap: Any, uids: list[bytes], done: Callable[[bytes], str]
    ) -> list[tuple[bytes, int, EmailMessage]]:
        """The UID, size and header of the messages of the sender and subject asked for, in the
        order of uids; their headers fetched BATCH at a time. The others are done with
        (remembered), as nothing of them is the job's."""
        found = []
        for start in range(0, len(uids), BATCH):
            batch = uids[start : start + BATCH]
            status, data = imap.uid("FETCH", uid_set(batch), HEADERS)
            if status != "OK":
                raise SourceError(f"the IMAP server could not give the messages' headers in {self.settings['folder']}")
            headers = fetched_headers(data)
            for uid in batch:
                if uid not in headers:
                    continue
                size, raw = headers[uid]
                header = email.message_from_bytes(raw, policy=email.policy.default)
                if self.matches(header):  # type: ignore[arg-type]
                    found.append((uid, size, header))
                else:
                    self.remember(done(uid))
        return found  # type: ignore[return-value]

    def found_line(self, found: int, fresh: int, matching: int) -> Said:
        """What the search found in the folder, for the progress log."""
        folder = str(self.settings["folder"])
        if not found:
            return said("Folder {folder}: no messages found", folder=folder)
        if not fresh:
            return said_n(
                "Folder {folder}: no new messages, %n done with in an earlier run",
                "Folder {folder}: no new messages, %n done with in earlier runs",
                found,
                folder=folder,
            )
        return said_n(
            "Folder {folder}: %n new message, {matching}",
            "Folder {folder}: %n new messages, {matching}",
            fresh,
            folder=folder,
            matching=said_n(
                "%n from the sender and with the subject asked for",
                "%n from the sender and with the subject asked for",
                matching,
            ),
        )

    def unmatched_line(self, fresh: int) -> Said:
        """New messages, none of them of the sender and subject asked for: the patterns named (a
        warning, as a pattern that never matches looks like a mailbox without news)."""
        folder = str(self.settings["folder"])
        sender, subject = str(self.settings["from_pattern"]), str(self.settings["subject_pattern"])
        if sender and subject:
            return said_n(
                "Folder {folder}: %n new message, not from “{sender}” with a subject like “{subject}”",
                "Folder {folder}: none of the %n new messages is from “{sender}” with a subject like “{subject}”",
                fresh,
                folder=folder,
                sender=sender,
                subject=subject,
            )
        if sender:
            return said_n(
                "Folder {folder}: %n new message, not from “{sender}”",
                "Folder {folder}: none of the %n new messages is from “{sender}”",
                fresh,
                folder=folder,
                sender=sender,
            )
        return said_n(
            "Folder {folder}: %n new message, without a subject like “{subject}”",
            "Folder {folder}: none of the %n new messages has a subject like “{subject}”",
            fresh,
            folder=folder,
            subject=subject,
        )

    @staticmethod
    def message_line(header: EmailMessage, what: Said) -> Said:
        """A message of the sender and subject asked for, and what the job takes from it."""
        values = Mail.message_values(header)
        return said(
            "Message from {sender} of {date}, “{subject}”: {what}",
            sender=values["from"] or values["sender"],
            date=values["date"],
            subject=values["subject"],
            what=what,
        )

    def taken_line(self, attachments: int, links: int) -> Said:
        """What the job takes from a message: its attachments and links, or why nothing."""
        parts = [said_n("%n attachment", "%n attachments", attachments)] if attachments else []
        if links:
            parts.append(said_n("%n link", "%n links", links))
        if parts:
            return listed(parts, "unit")
        if self.links() and self.attached():
            return said(
                "nothing to fetch: no attachment of the names, types and sizes asked for, no link the patterns take"
            )
        if self.links():
            return said("nothing to fetch: no link the patterns take")
        return said("nothing to fetch: no attachment of the names, types and sizes asked for")

    def newest_code(self, imap: Any, after: float, pattern: str) -> str:
        """The code in the newest message of the sender and subject asked for that came in after
        the time (code_from_mail), or ""; read with BODY.PEEK, nothing is marked."""
        uids = self.search(imap)[:CODE_MESSAGES]
        if not uids:
            return ""
        status, data = imap.uid("FETCH", uid_set(uids), "(UID INTERNALDATE BODY.PEEK[HEADER.FIELDS (FROM SUBJECT)])")
        if status != "OK":
            raise SourceError(f"the IMAP server could not give the messages' headers in {self.settings['folder']}")
        found = []
        for index, part in enumerate(data or []):
            if not (isinstance(part, tuple) and len(part) > 1):
                continue
            after_part = data[index + 1] if index + 1 < len(data) and isinstance(data[index + 1], bytes) else b""
            meta = part[0] + b" " + after_part
            uid = re.search(rb"UID (\d+)", meta)
            header = email.message_from_bytes(part[1], policy=email.policy.default)
            if uid and arrived(meta) >= after and self.matches(header):  # type: ignore[arg-type]
                found.append((arrived(meta), int(uid.group(1)), uid.group(1)))
        for _, _, uid in sorted(found, reverse=True):
            status, data = imap.uid("FETCH", uid, "(BODY.PEEK[])")
            if status != "OK":
                continue
            code = code_in(email.message_from_bytes(fetched_bytes(data), policy=email.policy.default), pattern)  # type: ignore[arg-type]
            if code:
                return code
        return ""

    def address(self, uid: str) -> str:
        """A message's address, for the progress log."""
        return f"imap://{self.settings['host']}/{self.settings['folder']};UID={uid}"

    def wanted_attachments(self, message: EmailMessage, uid: str) -> list[tuple[str, str, int, EmailMessage]]:
        """The message's attachments of the names, type and size asked for, known or not: their
        keys, file names, positions and parts."""
        message_id = str(message.get("Message-ID", "")).strip() or uid
        names = str(self.settings["filename_pattern"])
        found = []
        index = 0
        for part in message.walk():
            filename = part.get_filename()
            if not filename or part.is_multipart():
                continue
            index += 1
            filename = safe(filename, 200) or f"attachment-{index}"
            if not pattern_search(names, filename):
                continue
            payload = part.get_payload(decode=True)
            if isinstance(payload, bytes) and self.wanted(payload, part.get_content_type()):
                found.append((f"mail:{message_id}#{index}:{filename}", filename, index, part))
        return found  # type: ignore[return-value]

    def attachments(  # pylint: disable=too-many-arguments,too-many-positional-arguments
        self,
        message: EmailMessage,
        uid: str,
        wanted: list[tuple[str, str, int, EmailMessage]],
        seen: Callable[[str], bool],
        keys: list[str],
    ) -> Iterator[Item]:
        """The wanted attachments (wanted_attachments) not known yet (their keys added to keys),
        each read when the run is at it."""
        values = self.message_values(message)
        for key, filename, index, part in wanted:
            if seen(key):
                continue
            payload = part.get_payload(decode=True)
            self.current = (key, payload if isinstance(payload, bytes) else b"")
            keys.append(key)
            yield self.item(key, filename, values | {"index": index}, uid)
            self.current = None

    def wanted_links(self, message: EmailMessage, uid: str, seen: Callable[[str], bool]) -> list[tuple[str, str, str]]:
        """The message's links the job takes, known or not: their keys, addresses and texts. The
        failed tries of each (TRIED) are kept for its fetch."""
        message_id = str(message.get("Message-ID", "")).strip() or uid
        found = maillinks.wanted_links(
            message, str(self.settings["link_pattern"]), str(self.settings["link_text_pattern"])
        )
        taken = []
        for address, text in found:
            key = f"{maillinks.KEY}{message_id}|{patterns.stable_url(address)}"
            self.tries[key] = next((n for n in range(LINK_TRIES, 0, -1) if seen(f"{TRIED}{n}:{key}")), 0)
            taken.append((key, address, text))
        return taken

    def linked(  # pylint: disable=too-many-arguments,too-many-positional-arguments
        self,
        message: EmailMessage,
        uid: str,
        wanted: list[tuple[str, str, str]],
        seen: Callable[[str], bool],
        keys: list[str],
    ) -> Iterator[Item]:
        """The files of the wanted links (wanted_links) not fetched yet (their keys added to
        keys): named as their answer names them (pending), a stand-in from the address before."""
        values = self.message_values(message)
        for key, address, text in wanted:
            if seen(key):
                continue
            keys.append(key)
            stand_in = patterns.link_values(address, text, 1)
            link = values | {"url": address, "text": stand_in["text"], "host": stand_in["host"]}
            item = self.item(key, safe(stand_in["filename"], 200) or "download", link, uid)
            yield dataclasses.replace(item, url=address, pending=item.problem is None)

    def item(self, key: str, filename: str, values: dict, uid: str) -> Item:
        """An attachment: its path from the message's values and its file name (an item that
        fails alone when the name cannot be made)."""
        stem, ext = posixpath.splitext(filename)
        values = values | {"filename": filename, "stem": stem, "ext": ext}
        url = self.address(uid.split(":")[-1])
        try:
            path = patterns.render_path(str(self.settings["path"]), values, "the message")
        except (KeyError, ValueError) as error:
            problem = SourceError(f"the file name: {str(error).strip(chr(39))}")
            return Item(key=key, path="", url=url, values=values, problem=problem)
        return Item(key=key, path=path, url=url, values=values)

    def wanted(self, payload: bytes, content_type: str) -> bool:
        """Whether an attachment is of the job's type and size: another one (a signature's logo,
        say) is not the job's, and is left out rather than failing the run."""
        if not download.accepts(download.file_types(self.settings), content_type, payload):
            return False
        largest = download.largest(self.settings)
        return int(self.settings["min_size"] or 0) <= len(payload) <= largest

    @staticmethod
    def message_values(message: EmailMessage) -> dict:
        """What a message gives its attachments' names and tags."""
        name, address = email.utils.parseaddr(str(message.get("From", "")))
        try:
            sent = email.utils.parsedate_to_datetime(str(message.get("Date", "")))
        except (TypeError, ValueError):
            sent = None
        sent = sent or datetime.datetime.now(datetime.UTC)
        return {
            "from": safe(address),
            "sender": safe(name or address),
            "subject": safe(str(message.get("Subject", ""))),
            "date": sent.strftime("%Y-%m-%d"),
            "year": sent.year,
            "month": sent.month,
            "day": sent.day,
        }

    def fetch(self, item: Item, dest: BinaryIO) -> Item | None:
        if item.key.startswith(maillinks.KEY):
            target = int(self.settings["link_job"] or 0)
            try:
                name = maillinks.fetch_link(
                    self.client,
                    item.url,
                    dest,
                    self.settings,
                    self.sleep,
                    lambda url: self.hand_over(target, url) if target else maillinks.NO_JOB,
                )
            except (Refused, AuthError):
                raise
            except SourceError as error:
                raise self.put_off(item.key, error) from error
            named = self.item(item.key, name, item.values, item.url)
            path = download.with_extension(named.path, self.settings) if named.path else ""
            return dataclasses.replace(item, path=path or item.path, values=named.values, pending=False)
        if self.current is None or self.current[0] != item.key:
            raise SourceError(f"{item.path} was not read from the mailbox")
        dest.write(self.current[1])
        return None

    def put_off(self, key: str, error: SourceError) -> SourceError:
        """A linked file whose site did not answer (or refused a redirect, or broke off): one
        link's trouble, not the mailbox's, so no failure of the run. Tried again in the next
        runs (Postponed), given up for good (Refused) after LINK_TRIES runs."""
        tries = self.tries.get(key, 0) + 1
        self.remember(f"{TRIED}{tries}:{key}")
        if tries >= LINK_TRIES:
            return Refused(f"{error} (given up after {LINK_TRIES} runs)")
        return Postponed(f"{error} (try {tries} of {LINK_TRIES})")

    def access_token(self) -> str:
        """An access token for the mailbox, from the refresh token (and the provider's newer
        refresh token kept for the next run, when it sends one)."""
        if self.client is None:
            raise SourceError("no connection for OAuth2")
        refresh = self.refreshed or self.secrets.get("refresh_token", "")
        client_id = self.secrets.get("client_id", "")
        if not refresh or not client_id:
            raise AuthError("OAuth2 needs the job's client ID and refresh token (its account)")
        data = {"grant_type": "refresh_token", "refresh_token": refresh, "client_id": client_id}
        if self.secrets.get("client_secret"):
            data["client_secret"] = self.secrets["client_secret"]
        answer = self.client.post(self.token_endpoint(), data=data)
        token = answer.json() if answer.headers.get("content-type", "").startswith("application/json") else {}
        if answer.status_code != 200 or not token.get("access_token"):
            reason = token.get("error_description") or token.get("error") or f"answer {answer.status_code}"
            raise AuthError(f"the OAuth2 provider refused the refresh token: {reason}")
        if token.get("refresh_token") and token["refresh_token"] != refresh:
            self.refreshed = str(token["refresh_token"])
        return str(token["access_token"])

    def token_endpoint(self) -> str:
        """The provider's token endpoint."""
        auth = str(self.settings["auth"])
        return OAUTH_TOKEN_URLS.get(auth) or str(self.settings["token_url"]).strip()

    def restore(self, session: dict) -> None:
        # A refresh token the provider replaced in an earlier run (Microsoft's rotate).
        if session.get("refresh_token"):
            self.refreshed = str(session["refresh_token"])

    def session(self) -> dict | None:
        return {"refresh_token": self.refreshed} if self.refreshed else None

    def close(self) -> None:
        if self.imap is not None:
            try:
                self.imap.logout()
            except (imaplib.IMAP4.error, OSError):
                pass
            self.imap = None
        self.current = None


# A step "type the code from e-mail": the code when the step names no pattern (the first number of
# 6 to 8 digits), how long it waits for the message by default (s), how often it looks, and the
# grace before the step began a message may have come in: the step before it (the click that sent
# the code) waits for its page to settle, up to some 15 s, while the message may arrive already.
CODE_PATTERN = r"(?<![\d#])\d{6,8}(?!\d)"
CODE_WAIT = 180
CODE_POLL = 5
CODE_GRACE = 60
# The newest messages looked at in each round.
CODE_MESSAGES = 20
# What the account's "code_mailbox" may set, besides its sign-in (the user, the password, OAuth2's).
MAILBOX_SETTINGS = ("host", "port", "folder", "auth", "token_url")
MAILBOX_SECRETS = {
    "user": "username",
    "username": "username",
    "password": "password",
    "client_id": "client_id",
    "client_secret": "client_secret",
    "refresh_token": "refresh_token",
}
INTERNALDATE = re.compile(rb'INTERNALDATE "([^"]+)"')


def code_mailbox(secrets: dict[str, str]) -> tuple[dict, dict[str, str]]:
    """The code mailbox's settings and sign-in from the account's "code_mailbox": "key = value" (or
    "key: value") per line. Without a user and password of its own (nor OAuth2's), the account's
    username and password sign in (a site whose login is the mailbox's)."""
    settings: dict = {}
    sign_in: dict[str, str] = {}
    for line in secrets.get("code_mailbox", "").splitlines():
        key, separator, value = line.partition("=") if "=" in line else line.partition(":")
        key, value = key.strip().lower(), value.strip()
        if not separator or not value:
            continue
        if key in MAILBOX_SETTINGS:
            settings[key] = value
        elif key in MAILBOX_SECRETS:
            sign_in[MAILBOX_SECRETS[key]] = value
    if not settings.get("host"):
        raise AuthError("the sign-in sends a code by e-mail: set the mailbox for codes in the job's account")
    if not sign_in.get("username"):
        sign_in["username"] = secrets.get("username", "")
    if not sign_in.get("password") and not sign_in.get("refresh_token"):
        sign_in["password"] = secrets.get("password", "")
    return settings, sign_in


def arrived(meta: bytes) -> float:
    """When a message came into the mailbox (its INTERNALDATE in a FETCH's answer), as a time();
    0 when the answer has none."""
    found = INTERNALDATE.search(meta)
    if not found:
        return 0.0
    try:
        return email.utils.parsedate_to_datetime(found.group(1).decode().replace("-", " ", 2)).timestamp()
    except (TypeError, ValueError):
        return 0.0


def code_in(message: EmailMessage, pattern: str) -> str:
    """The code in the message: the pattern's group "code", else its first group, else its match;
    searched in the subject, then the plain text, then the HTML's text (without styles and
    scripts, whose colours look like codes). "" when there is none."""
    texts = [str(message.get("Subject", ""))]
    for kind in ("plain", "html"):
        part = message.get_body(preferencelist=(kind,))
        if part is None or part.get_content_subtype() != kind:
            continue
        content = str(part.get_content())
        if kind == "html":
            page = BeautifulSoup(content, "html.parser")
            for hidden in page(["style", "script", "head"]):
                hidden.decompose()
            content = page.get_text(" ")
        texts.append(content)
    for text in texts:
        match = pattern_search(pattern, text)
        if match:
            groups = match.groupdict()
            return str(groups.get("code") or (match.group(1) if match.re.groups else match.group(0)))
    return ""


def code_from_mail(step: dict, secrets: dict[str, str], began: float, pause: Callable[[float], None]) -> str:
    """The code of a step "mail-code": the newest message of the step's sender and subject
    (patterns, empty: any) that came into the code mailbox (code_mailbox) after the step began
    (less CODE_GRACE), read-only, its code found with the step's regex (CODE_PATTERN without).
    Waits for it up to the step's "wait" seconds, looking every CODE_POLL (pause: the run's or the
    test's wait, which a stop ends); SourceError when none comes. The code is in no message."""
    settings, sign_in = code_mailbox(secrets)
    filters = {"from_pattern": str(step.get("from") or ""), "subject_pattern": str(step.get("subject") or "")}
    with download.guarded_client() as client:
        mailbox = Mail(settings | filters | {"since_days": 1}, sign_in, client)
        deadline = time.monotonic() + int(step.get("wait") or CODE_WAIT)
        try:
            imap = mailbox.open()
            while True:
                code = mailbox.newest_code(imap, began - CODE_GRACE, str(step.get("regex") or CODE_PATTERN))
                if code:
                    return code
                if time.monotonic() >= deadline:
                    raise SourceError(
                        f"no code came by e-mail to {settings['host']} within {int(step.get('wait') or CODE_WAIT)} s "
                        "(of the step's sender and subject)"
                    )
                pause(CODE_POLL)
                # New messages show after a command; NOOP asks the server for them.
                imap.noop()
        finally:
            mailbox.close()
