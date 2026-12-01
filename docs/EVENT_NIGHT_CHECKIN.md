# Event night check-in guide

One page for organizers and door staff. Print it with the attendee list.

## The day before: set up your authenticator app (door staff, 10 minutes)
1. Open the invitation email from AI Pitch & Beyond and click the link. Choose a password.
2. Install an authenticator app on the phone you'll use at the door (Google Authenticator, Microsoft Authenticator,
   1Password or Authy).
3. Sign in at **/login.html**. Scan the QR code shown with the authenticator app and type the 6-digit code.
4. You land on **Check-in**. If it says you have no access, tell the organizer: your access may not be set up yet
   or may have expired.
Don't leave this until doors open: the codes need your phone's clock to be right, and the first sign-in takes a minute.

## Before doors open (organizer, 30 minutes before)
- [ ] **Add door staff:** Admin → Events and tickets → *Manage* → **Door staff** → enter their email → *Invite and give
      check-in access*. Access is for this event only and ends automatically at the end of the day after the event.
- [ ] **Print the backup list:** Admin → event → **Export attendee list (CSV)** → open in a spreadsheet → print
      (name, ticket type, checked-in column). Delete the Email column before printing: door staff only need names. Keep it at the door.
- [ ] Each scanner phone: charged, screen brightness up, signed in on **/admin/check-in.html**, correct event
      selected at the top (it picks today's event automatically).
- [ ] The counter reads "X of Y checked in", where Y is tickets issued (not venue capacity, which is optional and
      may be blank). Know the room's real safety limit from the venue, separately.
- [ ] Test one scan with an organizer's ticket, then check the counter ("X of Y checked in") goes up.
- [ ] Check the venue Wi-Fi or mobile signal at the door.

## Scanning
1. Tap **Start scanning** and allow the camera.
2. Hold the phone 15–30 cm from the attendee's QR code until the result appears. One code at a time.
3. Read the colour, then say the name back to the attendee.
4. Tap **Stop scanning** when the queue is gone to save battery.

## The three results
| Colour | Means | Do |
|---|---|---|
| **Green: "Checked in"**, with name and ticket type | Valid ticket, checked in now | Welcome them in |
| **Yellow: "Already checked in"**, with the time | This ticket was already used | Ask if they stepped out and came back. If the name doesn't match the person, call an organizer |
| **Red** | Not valid. It says why: *Not a valid ticket*, *Refunded ticket*, *Cancelled ticket*, or *Different event* (with the right event) | Don't admit. Search by name (below), or send them to an organizer |

## Manual search (no QR, phone dead, screenshot won't scan)
Type at least two letters of their name, or their email, in **Find someone by name or email**. You'll see names and
ticket types only (emails are never shown). Tap **Check in** next to the right person. The result shows the same
three colours. Ask for the name on the ticket. If two people share a name, ask an organizer.

## If the connection drops
A red **No connection** banner appears at the top. Scans are **not** being recorded while it shows.
1. Switch to the printed list: find the name, tick it, write the time.
2. When the banner disappears, carry on scanning. After the event, an organizer can mark the people ticked on
   paper as checked in by searching for each name on the check-in page.

## Refunds, cancelled or wrong-event tickets
Door staff can't change tickets. Send the person to an organizer, who can check the attendee list in Admin.

## End of the night (organizer)
- [ ] Mark anyone ticked on the paper list as checked in (manual search → **Check in**).
- [ ] Admin → event → **Export attendee list (CSV)** for your records (includes check-in times).
- [ ] Remove door staff access (Admin → event → Door staff → *Remove access*), or let it expire automatically.
- [ ] Shred the printed list: it contains personal data.
