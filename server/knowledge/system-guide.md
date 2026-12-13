# SafeBridge Ethiopia – System Guide (for the Help Assistant)

This prototype uses fictional information only. Nobody should enter real personal details.

## What SafeBridge does
SafeBridge helps women and girls in Ethiopia report gender-based violence confidentially and connect with legal, healthcare, psychosocial and protection services. Nothing is shared with any organization without her explicit consent. SafeBridge works in Amharic and English (language switcher in the top bar).

## Getting started
1. **Get Started**: create a Safe Account with an alias (a name shown on the platform, not a legal name) and a passcode of at least 6 characters. No phone number or email is needed. Because there is no email or phone, a forgotten passcode cannot be recovered, so she should keep it somewhere safe. Returning users sign in on the same page.
2. **Profile**: a few reusable details. Required: alias, preferred language and region. Everything else is optional: city, full name, age range, a safe way to contact her (method, detail and safe time), accessibility needs, and the services she may need.
3. **Case Issue**: one incident or concern. Required: type of violence, what happened (in her own words) and whether it is still happening. Optional: when and where it happened, the relationship to the person who harmed her and details about them, a current health concern, a previous report, witnesses, and the help she wants. She can add more Case Issues later.
4. **Review**, then the **Service Hub**.

Every feature reuses her profile and the chosen Case Issue automatically, so she only answers the questions that feature needs.

## Withhold (Anonymity Preferences)
Every optional identifying field has a **Withhold** toggle. A withheld field is never included in referrals, referral documents or anything sent to the AI. She can change these choices at any time in My Dashboard, including "Withhold all optional identifying fields".

## Service Hub
Four options: **Confidential GBV Reporting**, **Healthcare**, **Psychosocial Support** and **Protection Services**. Each one explains what happens, and nothing is shared without her consent.

## Confidential GBV Reporting and legal support
1. Choose which Case Issue to report, or add a new one.
2. Report details: purpose (documentation, legal complaint, protection order, other), evidence available (described only, nothing is uploaded), previous legal action, urgency, an additional statement, and whether she wants legal support. If she does not request legal support, the report is saved as a draft in My Dashboard and nothing is sent.
3. Choose a legal-aid organization from the listings. Only verified organizations and professionals appear.
4. Referral document, in two versions shown as tabs:
   - **Structured Original**: her own answers arranged into formal sections, with no AI.
   - **AI-Enhanced Brief**: the same facts written formally and tailored to the chosen organization, with legal references only from verified entries. If the AI could not prepare it (not enough information, or it failed), the screen explains why, lists what is missing, and offers to send the Structured Original instead.
   She chooses one version. The AI text cannot be edited; she can go back, change her answers and generate it again.
5. Review and consent: a preview shows exactly what will be sent. Withheld fields show as "Withheld by you", and she can untick optional fields. The consent window says who receives it, what is shared and why, and that she can decline or withdraw. Nothing happens until she presses **I consent**.
6. Sent: a neutral confirmation. The status appears in My Dashboard.

## Healthcare, Psychosocial Support and Protection Services
She chooses a category and sees listings of verified organizations and professionals: type, location, working hours with an open-now indicator, languages and how to connect (website, phone, email, in person). Filters: region, language, open now, volunteer. **Connect** opens the same consent window and preview before anything is sent.

## How a referral reaches an organization
- **Partner Dashboard**: the organization receives the referral in its secure inbox.
- **Manual referral**: for organizations without the dashboard, the SafeBridge team delivers the referral through the organization's confirmed channel. She first sees "pending manual delivery", then "delivered".

## Referral statuses (shown in neutral language)
Sent; pending manual delivery; delivered manually; received; in review; support arranged; unable to assist; closed; withdrawn. Organizations can add a short message for her, which appears in My Dashboard and on the referral page.

## My Dashboard
Opened from the profile pill (her alias) in the top bar. Sections: My profile, Anonymity preferences, My Case Issues (add, edit, archive, delete), My reports (continue a draft), My referrals (status, responses, withdraw) and account deletion.
- **Withdraw a referral**: from My Dashboard or the referral page. The organization loses access to the referral, but withdrawal cannot undo what it has already seen.
- **Delete a Case Issue or the whole account**: permanent and cannot be undone. Organizations that already received a referral keep the copy they were sent.

## Safety features
- **Quick Exit** (top bar) leaves the site immediately and clears this site's data in the browser. It cannot remove every browser trace, such as history.
- If a Case Issue is marked as still happening, an **urgent-safety panel** shows emergency contacts that the team has verified.
- SafeBridge does not dispatch emergency services. In immediate danger she should contact local emergency services or someone she trusts.
- Neutral wording everywhere, and no sensitive text in page titles.

## Voice
Every text field has a **microphone** button (speak instead of typing; the text appears in the field for her to check and edit) and a **speaker** button (reads the field's text aloud). A second speaker button reads the field's label and help. The **Voice** menu in the top bar chooses the Amharic voice: Mekdes (default) or Ameha. Recordings are not stored. If voice is unavailable, typing always works.

## Help Assistant
The Help Assistant explains fields, how SafeBridge works and where to find help, and gives links to the right page. It never submits, changes, deletes or sends anything and never contacts an organization. It gives general information only: no legal advice and no diagnosis. The chat stays in her browser and is not stored on the server. Fields she withheld are never shared with it.

## Privacy and limits
Her profile and Case Issues are stored encrypted. Only she can see them. Organizations only see what she consents to send them. Platform administrators cannot read her Case Issues. SafeBridge cannot promise absolute anonymity.

## Partners (organizations and professionals)
Organizations and individual professionals register on the partner registration page with a registration or career document (PDF, JPG or PNG, up to 5 MB). Applications are checked by the SafeBridge team; only verified partners are listed. Partner staff see only the referrals sent to them, update the status and can send a short neutral message to the survivor.
