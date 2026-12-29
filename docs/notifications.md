# Notifications

How Seed Bible tells people that something happened while they weren't looking:
a friend request, a new release, and in time many other things.

**In short.** A bell on the Today screen opens a list of notifications. Each one
can be acted on (accept a friend request) or dismissed. A toast announces new
ones, including right after signing in. People who turn on push notifications
on a device also get them on that device's lock screen, even when Seed Bible
is closed.

## 1. What a notification is

A notification is a short message about one thing that needs the person's
attention. Notifications are different from the Community feed on Today:

|                                    | Community feed                             | Notifications                            |
| ---------------------------------- | ------------------------------------------ | ---------------------------------------- |
| What it shows                      | What friends have been reading and writing | Things addressed to _you_                |
| Read / unread                      | No                                         | Yes — the bell shows how many are unread |
| Dismiss                            | No                                         | Yes — each one can be dismissed          |
| Actions                            | Open a note or a passage                   | Accept a request, open release notes, …  |
| Reaches you when the app is closed | No                                         | Yes, with push turned on                 |

Every notification has:

- an **id** that stays the same for as long as the thing it's about exists
  (`friend-request:<request id>`, `app-update:1.18.0`). Read and dismissed
  state is stored against this id.
- a **kind**, which decides how it's drawn and what its actions are.
- a **time** (`createdAtMs`), used for sorting newest first.

### Kinds built so far

| Kind            | Id                                      | Comes from                                                                | Actions                             |
| --------------- | --------------------------------------- | ------------------------------------------------------------------------- | ----------------------------------- |
| `friendRequest` | `friend-request:<shared permission id>` | `FriendsManager.incomingRequests`                                         | Accept, Decline, open their profile |
| `sessionInvite` | `session-invite:<shared permission id>` | `SessionInvitesManager.invites`                                           | Join, open their profile            |
| `appUpdate`     | `app-update:<version>`                  | The app noticing it's running a newer version than this account last used | See what's new (the release notes)  |

### Kinds planned next

These fit the same model without changes to the manager; each is a new
_source_ (section 3) plus a row in the feed.

- **Friend request accepted** — "Ada accepted your friend request". The relay
  (section 7.2) can push it the same way as a request; the in-app version needs
  the friends list to say when each friendship started.
- **Announcements from the Seed Bible team** — a `publicRead` data record in a
  team-owned record holds the text; a team-owned CasualOS notification with the
  `publicRead` marker carries the push (section 7).

## 2. Where it lives in the code

| Piece                                                    | File                                                     |
| -------------------------------------------------------- | -------------------------------------------------------- |
| Types, sources, read/dismiss state, toast rules          | `managers/NotificationsManager.tsx`                      |
| Stored state format and merging                          | `managers/NotificationState.ts`                          |
| Invites to shared sessions, and looking for new ones     | `managers/SessionInvitesManager.ts`                      |
| Push on this device: permission, subscription, sending   | `managers/PushNotificationsManager.tsx`                  |
| Bell and unread badge on Today                           | `components/TodayPane/NotificationsButton.tsx`           |
| The list itself                                          | `components/NotificationsFeed/`                          |
| The "get notifications on this device" card in the list  | `components/NotificationsFeed/PushNotificationsCard.tsx` |
| Push relay on our server                                 | `server/notifications.ts`                                |
| Showing a push and handling a tap, in the service worker | `standalone/swPush.ts`, wired up in `standalone/sw.ts`   |

(Paths under `managers/` and `components/` are inside
`packages/seed-bible/seed-bible/`.)

## 3. Sources

The manager doesn't know where notifications come from. Each kind has a
**source**: a signal holding that kind's current notifications, plus a flag for
whether it has finished its first load.

```ts
interface NotificationSource {
  notifications: ReadonlySignal<AppNotification[]>;
  /** False until the first load for the signed-in account has finished. */
  isReady: ReadonlySignal<boolean>;
}
```

A source only says what exists _right now_. A friend request that was accepted
or withdrawn simply stops being listed, and its notification goes with it. That
keeps the list honest without the manager tracking every change itself.

Adding a kind means: add it to the `AppNotification` union, write a source,
register it in `createNotificationsManager`, and draw it in the feed.

## 4. Read and dismissed

**Unread** means the person hasn't opened the list since the notification
appeared. Opening the list marks everything in it as seen. What arrives
while it's open is seen too, once the tab is one somebody can see. The bell's
badge is the unread count.

**Dismissed** means the person removed it from the list. Dismissing a friend
request only hides the notification: the request is still waiting in the
Friends screen, and Accept/Decline there still work.

### Where that's stored

Both are kept per account, so reading a notification on the phone clears it on
the laptop too:

- **On the account:** a data record item at address `notifications` in the
  person's own record, with the `private` marker so only they can read it. (Not
  in the profile — the profile is `publicRead`.)
- **On the device:** a copy in `localStorage` under
  `sb-notifications:<user id>`, so the badge is right as soon as the page loads,
  before the account copy arrives. Signed out, the device copy is the only
  copy (`sb-notifications:signed-out`). Several tabs share it: each save
  merges with what's already there rather than replacing it, and each tab
  picks up the others' saves (the browser's `storage` event), so a tab opened
  earlier can't bring back what another tab dismissed.

```ts
interface NotificationState {
  /** Notification id → when it was first seen. */
  seen: Record<string, number>;
  /** Notification id → when it was dismissed. */
  dismissed: Record<string, number>;
  /** The newest app version this account has run; see 5.2. */
  appVersion: {
    version: string;
    previousVersion: string | null;
    sinceMs: number;
  } | null;
}
```

**Merging.** CasualOS records have no version check: a write simply replaces
what's there. So every write reads the account copy first and merges: `seen`
and `dismissed` are combined (an id seen on either device counts as seen), and
`appVersion` keeps the newer version. Two devices writing at once can't undo
each other's reads or dismissals — the worst case is one device's change
arriving a write later.

**Pruning.** Entries older than 90 days are dropped on each write, so the
record doesn't grow forever. Nothing that old is still listed: friend requests
expire after 7 days and an update notice after 30.

**When the account copy can't be read** (offline, a server error), nothing is
written to it. Writing then would replace real read/dismissed state with this
device's partial copy.

## 5. Kinds in detail

### 5.1 Friend requests

Straight from `FriendsManager.incomingRequests`, one notification per person
(the friends manager already shows only each person's newest request). Its
actions call `friends.acceptRequest` / `friends.declineRequest`, the same as
the Friends screen.

Friend requests are only read when the app opens, on sign-in, and when the app
comes back into focus (at most every 30 seconds). With push turned on, a push
arriving while the app is open also triggers a refresh, so the new request
shows up straight away.

### 5.2 App updates

When the account first runs a newer version of Seed Bible than it last ran,
a "Seed Bible was updated to version 1.18.0 — see what's new" notification appears,
linking to that version's GitHub release notes. It stays for 30 days or until
dismissed, and only the newest update is ever listed.

The very first version an account runs with this feature doesn't produce a
notice: there's no "before" to compare with. Neither does a brand-new account.

The check waits for the account copy of the state to load, so a new device
signing in to an existing account compares against the version the account
last ran, not against nothing.

### 5.3 Session invites

A friend asking you to join the shared session they're in. Invites have no push
yet, so they're only seen with the app open.

**What an invite is.** A CasualOS shared permission request to one friend, like
a friend request, whose one permission has the marker
`session-invite:<session id>` (`sessionInvitePermission`). CasualOS shows a
request only to the two people it's between, so nobody else learns about the
session. The request is never accepted, so it never gives anyone access to
anything; it lasts 3 hours.

**Sending.** The share sheet of a session lists your friends, each with an
Invite button (`components/ShareModal/InviteFriends.tsx`). Anyone signed in can
invite, not only the host. Starting a session from the sheet leaves it open, so
friends can be invited straight away. When the session ends, each person's app
takes back the invites that person sent. One it can't take back, because the
browser was closed, runs out by itself.

**What's listed.** Only invites from friends (anyone can send anyone a request),
one per session, and not for a session that's already open in a tab. When
several friends invite you to the same session, dismissing or joining answers
all of their invites. So does joining the session another way, such as by its
link: its invites don't come back after you leave.

**Joining** opens the session over whatever is on screen and dismisses the
notification. If the session has ended, a toast says so instead of a tab opening
and closing again. A host who closed the browser never marks the session ended,
so joining waits up to 5 seconds for the host or a co-host to show up. If they
don't, a toast says the host isn't there and the invite stays in the list.

**Finding new ones.** An invite is only good while the session runs, so besides
the times friend requests are read, the app checks every minute while it's on
screen, signed in, with at least one friend or a friend request waiting for an
answer. That check (`friends.refreshOtherRequests`) reads one listing, not all
three, and only as far back as an invite could still be good. An invite from
someone who isn't in the friends list yet makes the app read that list again,
once per invite, since they may have just accepted.

## 6. Toasts

When new notifications arrive, a toast says so, and tapping it opens the list:

- one new notification: what it is — "Ada sent you a friend request";
- several: "You have 3 new notifications".

"New" means unread, not dismissed, and not yet announced **on this device**.
Each device remembers what it has announced (`sb-notifications-announced:<user
id>` in `localStorage`), so a notification is announced once per device: on the
phone when it arrives, and again on the laptop the next time it's opened — which
is the "after signing in" case.

The toast waits until every source has finished its first load and the account
copy of the state has loaded (or failed to). Otherwise it would announce
notifications that another device has already marked as seen, or announce
"1 new" and then "2 new" a moment later.

It also waits until it can be seen. A toast is gone in a few seconds, so a tab
in the background holds it until someone comes back to it, or leaves it to the
tab in front; a showcase page, which draws no toasts, holds it until the reader
is showing. On coming back, the lists and the account's state are read again
first, so it doesn't announce what was dealt with on another device meanwhile.

No toast while the list is open: the person is already looking at it. Opening
the list, from the bell or the toast, also takes away a toast still on screen
announcing new notifications.

With two tabs open, a tab checks what the other has already announced before
toasting, so the same notification isn't toasted twice. Two tabs deciding at
the very same moment can still both toast.

### Where notifications don't run

- **The Welcome screen** (signed out, or no reading history yet) shows the bell
  only while something is unread, so a missed toast still leaves a sign, and a
  new visitor's first screen stays clear of it.
- **Embeds** (`?embed=`), including a showcase page's reader frames, never start
  notifications at all: no toasts, no list, no icon number, and nothing read or
  saved. They're frames on someone else's site, or demos.
- **Showcase pages** draw their own screen with no bell and no modals. A push
  tapped there takes the window to the list instead of opening it in place.

## 7. Push notifications

### 7.1 What the person does

At the top of the notifications list, a card offers "Get notifications on this
device". Tapping it asks the browser for permission (browsers only allow that
from a tap). After that, a friend request reaches the phone's lock screen even
with Seed Bible closed. Tapping the push opens Seed Bible on Today with the list
open.

The card explains instead of offering when push can't work:

- **iPhone or iPad in Safari:** push only works once Seed Bible is added to the
  Home Screen (iOS 16.4 and later). The card says how.
- **Notifications blocked:** the person has to allow them in the browser's site
  settings; the card says so.
- **Browser without push, or push not set up on the server:** no card.

Turning it on is per device. Signing out turns it off for that device, because
otherwise the device would keep receiving the previous person's notifications
(CasualOS links a device to every account that signed in on it).

**In the code** this is `state.pushNotifications`. Its `status` decides what
the card shows:

| `status`        | Meaning                                                                      | The card                                 |
| --------------- | ---------------------------------------------------------------------------- | ---------------------------------------- |
| `checking`      | Still finding out (and always, on the server and before the first render)    | Nothing                                  |
| `unsupported`   | No push in this browser, no service worker (`pnpm dev`), or a branch preview | Nothing                                  |
| `unconfigured`  | The server's relay is off, or CasualOS answered that it can't send pushes    | Nothing (or "not available" after a tap) |
| `signed-out`    | Nobody is signed in, so there's no account to send to                        | Nothing                                  |
| `needs-install` | iPhone or iPad, in Safari rather than the Home Screen app                    | How to add it to the Home Screen         |
| `denied`        | Notifications are blocked for the site                                       | Where to unblock them                    |
| `off`           | Signed in, could be turned on                                                | "Turn on"                                |
| `on`            | This browser receives the signed-in account's pushes                         | "Turn off"                               |

`isBusy` and `error` (`dismissed`, `unavailable`, `failed`) are for the card's
button and message. `enable()` must be called straight from a tap.

On a first visit the service worker only registers once the page has finished
loading. The manager waits up to 10 seconds for it before saying
`unsupported`, and looks again if it turns up later, so a slow first load
still gets the offer.

If `/api/notifications/config` can't be read (offline, say), the status stays
`checking` rather than `unconfigured`, and it's read again when the app comes
back into view, so an installed app left open for days doesn't lose the offer
over one failed request.

Turning push on won't go ahead if the browser refuses to end a subscription
it already had: browsers hand back the existing subscription, so the new
account would be linked to the old account's endpoint and receive both
accounts' pushes. An error only lasts while the status it happened in does,
so the card never shows "couldn't turn on" next to "Turn off".

**Which account a device belongs to** is remembered on the device, under
`sb-push-user` in `localStorage`: the user id, the push endpoint, the notifier
and kinds of push it was set up for, and when it last registered with
CasualOS. `on` means that record names the signed-in user and this browser's current subscription. Any
subscription the record doesn't vouch for — left by an account that signed
out, by another account on a shared computer, or by a setup that failed
halfway — is ended as soon as the app sees it (on start, on a sign-in change,
when the app comes back into view, and when another tab changes the record).

**When a session ends by itself** (it expired, say), push ends as it does on
signing out, since the next person here may be someone else. The tab that
notices remembers the account right away (`sb-push-resume-user`), because
another open tab may end the subscription first, and if that account is the next
to sign in, push is turned on again without asking. Signing out by choice, a
suspended account, or someone else signing in first leaves it off.

**Turning it off** only ends this browser's subscription. It doesn't
unsubscribe the account from its notifications (that would turn push off on
all its devices at once) and doesn't take the notifier's permission away (the other
devices still need it).

### 7.2 How a push travels

CasualOS already stores push subscriptions and sends web pushes (its
"notification records"). What it doesn't allow is a stranger sending a push to
someone: no permission marker grants `send` to "anyone", and the friend request
itself grants nothing until it's accepted. So a friend request push goes
through a small relay on our own server, which checks the request is real
before anything is sent.

Pushes go to private notifications in the recipient's own record, one for each
category a person might want to mute on its own (`PUSH_ADDRESSES`). For now
there's one, `friends`, for friend requests and later accepted ones; `messages`
and `replies` are planned. Only its owner is subscribed to each, so a personal
push can't reach anyone else. Keeping them apart means a person could leave one
and keep the rest; the app has no setting for that yet. News for everyone would
use one public record instead (7.5).

```
 Ada's app                 Seed Bible server              CasualOS                 Ben's phone
    │ send friend request ──────────────────────────────────▶│                          │
    │ POST /api/notifications/friend-request                 │                          │
    │   {requestId}, Ada's session ─▶│                       │                          │
    │                                │ is this request real? │                          │
    │                                │ (as Ada) ────────────▶│                          │
    │                                │ send to Ben's record  │                          │
    │                                │ (as the notifier) ───▶│ web push ───────────────▶│
```

**Setting up a device (Ben's app, when Ben turns push on):**

1. Ask the browser for permission. This comes first, before any network
   request, because browsers only show the prompt while it still counts as
   part of the tap.
2. Subscribe the browser to push with CasualOS's VAPID key
   (`getNotificationsApplicationServerKey`, converted from URL-safe base64 to
   bytes). It's always a new subscription: any the browser already had is
   ended first, since CasualOS may still have it linked to someone else.
3. For each kind of push, create (or re-create) its notification in Ben's own
   record, with the `private` marker (`recordNotification`).
   Strangers can't subscribe to it or read it.
4. Subscribe Ben to it with this device (`subscribeToNotification`). CasualOS
   links the subscription to Ben's account, so every device Ben turns push on
   for receives it.
5. Allow one account, the **notifier**, to send to that one notification
   (`grantPermission`, `action: "send"`, on that resource only). The
   notifier gets no access to any of Ben's data.

If any step fails, the new browser subscription is ended again, the card says
it didn't work, and the status stays `off`; trying again starts over.

**Keeping it working.** Once a day, on start, the app registers the
subscription with CasualOS again (`registerPushSubscription`), in case
CasualOS dropped it: it does when a push to the device ever fails. A browser
that renewed its subscription (a new endpoint) is registered straight away.
If `/api/notifications/config` names a different notifier than the one the
device was set up for, or a kind of push it isn't set up for yet, the app
repeats steps 3 to 5 for what's missing.

**Sending (the relay, `server/notifications.ts`):**

1. Ada's app calls `POST /api/notifications/friend-request` with the request id,
   signed with Ada's session key.
2. The relay asks CasualOS, as Ada, for Ada's sent requests and checks this one
   is there: still waiting, made in the last 15 minutes, for the friends
   permission only.
3. It limits how often it sends (the numbers are below): once per request,
   a few times a day from one person to another, and a set number an hour per
   sender and per recipient.
4. It writes the text itself from Ada's public profile name. Ada's app can't
   choose what Ben's phone shows or where tapping it goes.
5. It answers Ada's app straight away, then sends as the notifier to Ben's
   `friends` in the background. If Ben never turned push on, CasualOS
   says the notification doesn't exist and nothing is sent. Answering before sending
   means Ada's app gets the same answer, just as fast, whether or not Ben has
   push on, so it can't find out.

Why a relay rather than letting friends' apps send directly: the request
arrives _before_ the two are friends, so there's no permission to send with;
and anyone able to send to Ben's record also spends Ben's push quota on the
CasualOS server.

Ada's app asks for the push only for a brand-new request: `FriendsManager`
calls its `onRequestSent` option when `sendRequest` really sent one, not when
the two were already friends, a request was already waiting, or Ben's own
request was accepted instead. The app doesn't wait for the answer; a push that
can't be sent is only logged.

**The relay's API.** Both routes answer JSON with `Cache-Control: no-store`.

`GET /api/notifications/config` → `{ "push": { "notifierUserId": "…",
"addresses": ["friends"] } }`, or `{ "push": null }` when the relay is off.

`POST /api/notifications/friend-request` with `{ "requestId": "…" }` and
`Authorization: Bearer <the sender's session key>` (bodies over 4 KB are
refused unread):

| Answer                                                                                               | When                                                                                                                                                                                                |
| ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 200 `{ "accepted": true }`                                                                           | The request qualifies; the push is sent in the background. Answered the same whether CasualOS takes it, the recipient never turned push on, or the send fails later (that's only in the server log) |
| 400 `invalid_request`                                                                                | The body isn't JSON with a `requestId` string                                                                                                                                                       |
| 401 `not_signed_in` / `invalid_session`                                                              | No bearer key, or one that isn't a live CasualOS session (a key CasualOS turned down in the last 5 minutes is refused without asking again)                                                         |
| 404 `request_not_found`                                                                              | The request isn't among the sender's sent requests                                                                                                                                                  |
| 409 `request_not_pending`, `not_a_friend_request`, `no_recipient`, `request_too_old`, `already_sent` | The request doesn't qualify, or was already pushed                                                                                                                                                  |
| 413 `body_too_large`                                                                                 | Over 4 KB                                                                                                                                                                                           |
| 429 `rate_limited` (with `Retry-After`)                                                              | Over a limit: see "Limits" below                                                                                                                                                                    |
| 502 `upstream_error`                                                                                 | CasualOS couldn't be reached or failed while checking the sender's request; the detail is only in the server log                                                                                    |
| 503 `busy` (with `Retry-After: 1`)                                                                   | 8 checks are already waiting on CasualOS                                                                                                                                                            |
| 503 `push_relay_off`                                                                                 | No notifier configured                                                                                                                                                                              |

Errors are `{ "error": "<code>" }`. What CasualOS said is never passed on.

**Limits.** All of them live in the server's memory (`server/notifications.ts`).
Each kind of push keeps its own counts (`DEFAULT_PUSH_KIND_LIMITS`), so a
friend request doesn't use up what a later kind, such as a chat message or a
shared playlist, may send between the same two people. A new kind adds its
own row there, with numbers that suit it. For friend requests:

| Limit                                     | Value      | Why                                                                                                                                                                                                                                                                                |
| ----------------------------------------- | ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pushes from one person to the same person | 3 a day    | Cancelling and re-sending a request makes a new request; without this, one person could buzz someone's phone all day and spend their CasualOS push quota. Issue 2002 asks for a push only the first time a request is sent; 3 is deliberate, so a genuine second try still arrives |
| Pushes to one recipient                   | 10 an hour | Caps the buzzing when many people friend someone at once, after an event say                                                                                                                                                                                                       |
| Checks per sender                         | 30 an hour | Counts every check of a sender's key that CasualOS accepts, found or not. High enough for a group leader friending a whole class, each of whom still gets their push                                                                                                               |

And for the relay as a whole, whatever it's pushing (`DEFAULT_RELAY_LIMITS`):

| Limit                              | Value                              | Why                                                                             |
| ---------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------- |
| Checks waiting on CasualOS at once | 8                                  | Beyond that the relay answers 503 `busy` without asking CasualOS                |
| Session keys CasualOS turns down   | 30 a minute, for everyone together | Stops made-up keys from making our server call CasualOS without end (see below) |

A made-up key that merely looks like a session key would otherwise reach
CasualOS every time, and every such call leaves from our server's one address,
which CasualOS may rate-limit. So keys CasualOS turns down share one budget.
While it's spent, only senders whose key CasualOS accepted in the last hour
are checked; anyone else gets 429 until the flood passes (their friend request
itself still goes through, only its push is skipped). A turned-down key is
remembered for 5 minutes and refused without asking again. Keys are only ever
remembered as SHA-256 hashes. There's deliberately no limit per IP address:
the server sits behind a CDN or load balancer, so every request would share
one address.

Slots are taken before CasualOS is asked, so requests sent at the same moment
can't all slip under a limit. A forged key naming someone else only holds
their slot while CasualOS is asked, and gives it back when CasualOS turns the
key down. A send that fails on the way gives back the recipient's and the
pair's slots, and the request can be pushed again; a send to someone without
push on still counts, or the limits would show who has push on. A request id
is remembered for 30 minutes after its push.

The push itself:

```json
{
  "title": "New friend request",
  "body": "Ada wants to be your friend on Seed Bible.",
  "icon": "https://favicon.ao.bot/pwa/pwa-192x192.png",
  "tag": "friend-request:sp-123",
  "timestamp": 1762750000000,
  "action": {
    "type": "open_url",
    "url": "https://seedbible.org/?notifications=open"
  }
}
```

Each request's push has its own `tag`. Phones replace a notification that has
the same tag, silently, so a shared tag would let a second request wipe out
the first on the lock screen.

The name comes from the sender's public profile, on one line and cut to 60
characters; with no name it's "Someone". No `topic` is sent: CasualOS passes
it to the push service, which rejects anything but up to 32 letters, digits,
`-` and `_` — and then the push silently never arrives while the call still
reports success.

The text is English for now: the relay doesn't know the recipient's
language. Writing it in their language means storing it somewhere the relay
can read (their public profile, say), or sending a short code the service
worker turns into text with its own translations.

### 7.3 The service worker

`standalone/sw.ts` gains two handlers (logic in `standalone/swPush.ts`):

- **`push`:** shows the notification. Browsers require every push to show
  something, so a push that can't be read still shows a plain "Seed Bible —
  you have a new notification". It also tells every open Seed Bible window
  (`postMessage({ type: "sb-push-received", tag })`), and
  `PushNotificationsManager` answers that with `notifications.refresh()`.
  Only an `open_url` action is used; a `webhook` action (which would have the
  device call a URL) and extra action buttons are ignored.
- **`notificationclick`:** focuses an open Seed Bible window and asks it to
  open the notifications list where it is (`postMessage({ type:
"sb-open-notifications" })` with a `MessageChannel` port). A window running
  this build opens the list, a modal over whatever it shows, and answers
  `{ opened: true }`, so nothing in progress there (a note being typed, a live
  shared session) is lost to a reload. A window that doesn't answer within a
  second (an older build) is taken to the notification's link instead, and a
  new window opens when there's none or the open one can't be navigated.
  Only links to the list (`/?notifications=open`) are opened in place; only
  links to Seed Bible's own site are followed at all, and anything else opens
  the home page. A branch preview window (`/b/...`) is never taken over.

"Seed Bible's own site" is the origin the service worker runs on, so
`NOTIFICATIONS_SITE_ORIGIN` (below) must be exactly that origin — with or
without `www.` as the site is served — or every tap opens the home page.

Only production (`main`) and alpha (`develop`, at the root of
alpha.seedbible.org) have a service worker, so push can't be tried in
`pnpm dev`. Alpha's worker also covers the branch previews under `/b/`, but it
never opens a push in one, so previews don't offer push either. Everything
else — the bell, the list, toasts, update notices — works everywhere.

### 7.4 Server configuration

The relay is off until it's given a notifier account. The notifier is a
CasualOS **service account**: an account that belongs to a program rather than
a person, with no email or password (casual-simulation/casualos#941). The relay
holds a private key, CasualOS's config holds the matching public one, and the
relay signs a request with its key to get a session, which lasts about an hour.
It gets the first at startup, replaces each before it runs out, and gets
another if CasualOS ends one early, so nobody has to renew anything.

| Variable                       | Default                                | What it's for                                                                               |
| ------------------------------ | -------------------------------------- | ------------------------------------------------------------------------------------------- |
| `NOTIFIER_USER_ID`             | _(unset — push relay off)_             | The service account's user id, which people who turn push on allow to send to them.         |
| `NOTIFIER_SERVICE_KEY_ID`      | _(unset — push relay off)_             | The key's `keyId` in CasualOS's `serviceAccounts.keys`.                                     |
| `NOTIFIER_SERVICE_PRIVATE_KEY` | _(unset — push relay off)_             | The private key: base64 of a 32-byte Ed25519 seed. A secret; keep it out of the repository. |
| `CASUALOS_SERVICE_AUDIENCE`    | the origin of `CASUALOS_AUTH_ENDPOINT` | Must match CasualOS's `serviceAccounts.audience`.                                           |
| `CASUALOS_AUTH_ENDPOINT`       | `https://auth.seedbible.org`           | The CasualOS records server.                                                                |
| `NOTIFICATIONS_SITE_ORIGIN`    | `https://seedbible.org`                | Where tapping a push goes, and the `Origin` CasualOS checks on API calls.                   |

`GET /api/notifications/config` tells the app whether push is available and
which account to allow as the notifier, and for which kinds of
push. When the relay is off, the app doesn't offer push at all.

A value that can't be used (a private key that isn't one, an origin that isn't
a URL, only some of the `NOTIFIER_` settings) turns the relay off with an error
in the log rather than stopping the server. Settings that look right but that
CasualOS refuses leave it on: the log then says at startup that CasualOS didn't
give the notifier a session, and pushes fail until that's fixed.

**Setting up the account**, once per environment. Alpha and production share
one CasualOS server, so give each its own key and `serviceId`; with a shared
one, alpha's key could send as production.

1. Make a key with
   `pnpm tsx workers/content-import/scripts/generateServiceKey.ts <keyId> <serviceId>`,
   for example `seed-bible-push-alpha-2026-12 seed-bible-push-alpha`. Ignore the
   `wrangler` commands it prints; those are for the import worker. It shows the
   private key on screen, so run it somewhere private.
2. Add the entry it prints to `serviceAccounts.keys` in CasualOS's config, and
   apply that.
3. With `NOTIFIER_SERVICE_KEY_ID` and `NOTIFIER_SERVICE_PRIVATE_KEY` set in the
   environment, run `pnpm tsx script/create-notifier-account.ts`. It prints the
   new account's user id. Run it once only: each run makes another account.
4. Set the three `NOTIFIER_` settings on the host. The log should say
   `Signed in to CasualOS as the notifier.`

To change the key, add a new one with the **same `serviceId`** to CasualOS's
config, switch the host to it, then remove the old entry. The account belongs
to the service, not the key, so its user id stays the same. If a key leaks,
remove its entry: its sessions stop working too.

**Before turning it on in production**, someone with access to
`auth.seedbible.org` should check that:

- web push (VAPID keys) is configured — without it every notification call
  answers `not_supported`;
- the default subscription tier allows notifications, with sensible
  `maxSentPushNotificationsPerPeriod` limits, and a `maxItems` no lower than
  the number of kinds of push (each is one item in the person's record);
- `https://seedbible.org` is an allowed API origin;
- the notifier account is set up as above, and the startup log says
  `push relay: on` and that it signed in.

None of this could be tried against the real server while it was built (the
build sandbox can't reach `auth.seedbible.org`), so on a first deploy also
check, with two test accounts on two devices:

- the relay signs in as the notifier, and CasualOS lets a service account send
  notifications;
- turning push on succeeds, and the `grantPermission` call for the notifier
  (a per-resource grant with no `options`) is accepted;
- turning it on a second time, on the same or another device, works (the
  grant and `recordNotification` are repeated each time);
- a friend request reaches the other device's lock screen, and tapping it
  opens Today with the list open;
- after signing out on a device, a new request no longer reaches it;
- CasualOS lists a person's sent requests newest first. The relay only looks
  through the first 5 pages, which is plenty for requests made in the last 15
  minutes if they come first (the in-memory store used in CasualOS's own tests
  sorts that way; the production store couldn't be checked from here).

**Custom Branding domains.** Push is off on a branding's own domain
(`bible.church.org`; see [custom-domains.md](custom-domains.md)), whatever
the `NOTIFIER_` settings say: there `GET /api/notifications/config` answers
`{ "push": null }`. Accounts on such a domain belong to the branding's studio
rather than to seedbible.org, a push's link opens the main site, and the relay
calls CasualOS in the main site's name. The bell, the list and toasts work
there as usual.

**Known limits.** The relay's limits live in each server process's memory, so
with several instances each keeps its own count. Signing out ends the
browser's subscription, but CasualOS only forgets the device the next time a
push to it fails.

### 7.5 Seed Bible Announcements (planned)

One public list for occasional news to everyone with push on: a release, an
event, an outage. Rarely used, and one list for all of it, so people can leave
it without losing personal pushes.

1. A team-owned record (in the Seed Bible studio, so the studio's quota
   applies) holds one notification, `announcements`, with the `publicRead`
   marker. Anyone can subscribe to it; only the team can send. The studio's
   CasualOS limits have to allow notifications first: they don't today, and
   everyone with push on would count towards `maxSubscribersPerItem`.
2. Devices subscribe to it when push is turned on, next to their own
   notifications (`/api/notifications/config` will say which record).
3. A script sends to it. The in-app update notice (5.2) already covers people
   who open the app, and doesn't use a notification record; the push reaches
   those who don't.

### 7.6 In the iOS and Android apps

The apps (`mobile/`) can't receive pushes yet. They ship without a service
worker, and the web views they run in don't offer web push, so the card
offering push never appears there (`PushNotificationsManager` reports
`unsupported` straight away instead of waiting for a worker). The bell, the
list, toasts and update notices work as on the website.

They can still send: a friend request sent from the app pushes to the
recipient's browsers like any other. The app's page runs on its own origin
(`capacitor://localhost` on iOS, `https://localhost` on Android), which only
exists on the phone, so the app calls the relay on the website instead
(`AppConfig.publicOrigin`). That call is cross-origin, so the relay answers
the CORS preflight and allows those two origins (`APP_ORIGINS` in
`server/notifications.ts`). Nothing else is allowed, and allowing them exposes
nothing: the relay is authorized by the session key in `Authorization`, never
by cookies. The app's call goes without `keepalive`, which browsers have
refused on a request that needs a preflight; the app's page isn't unloaded
when someone leaves it, so the call finishes anyway.

Native push (Apple's push service on iOS; on Android, Firebase Cloud Messaging
or an open alternative such as UnifiedPush) is a separate piece of work. It
needs a decision about the Android route, since Firebase's client depends on
Google Play Services, which isn't open source, and about where device tokens
would be kept, since the relay can't read anyone's records today.

## 8. Privacy and abuse

- The read/dismissed record is `private`: only its owner can read it.
- Each person's push notifications are `private`: nobody else can subscribe to
  them or see who's subscribed.
- The notifier can only send to those; it can't read anyone's data.
- Push text is written by the relay from public profile names, never by the
  sender's app.
- A push shows the sender's name on the lock screen, the way most apps show
  "Ada sent you a friend request".
- The relay's answer doesn't say whether the recipient has push on, and comes
  back before the push is sent, so neither its content nor its timing lets a
  stranger use friend requests to find out.
- One person can push another a friend request at most 3 times a day, however
  many times they cancel and re-send it.
- The relay keeps nothing on disk. Its once-per-request and per-hour limits
  live in memory, so a server restart resets them. That's acceptable here:
  every push still needs a real friend request made in the last 15 minutes.
