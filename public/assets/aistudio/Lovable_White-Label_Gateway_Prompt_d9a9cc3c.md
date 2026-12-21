Build a full-stack web application called "AI Gateway Hub" using React, TypeScript, Tailwind CSS, and Supabase (Auth, Database, and Edge Functions).

Use Lovable's built-in AI (powered by Gemini) as the intelligent AI Agent for the system.

**CRITICAL WHITE-LABEL REQUIREMENT (Strict Visibility Isolation):**
- Subaccounts / standard users (`user` role) must **NEVER** know that Cloudflare, Cloudflare AI Gateway, or Cloudflare Secrets Store is being used anywhere in the backend.
- In every page, toast notification, banner, chart, sidebar label, error message, API response, and AI Agent message visible to non-admin users, completely strip out the word "Cloudflare" and replace it with neutral platform branding such as **"AI Gateway"**, **"Gateway Engine"**, **"Platform Usage"**, or **"Secure Key Vault"**.
- Only the `super_admin` can see Cloudflare branding, Cloudflare settings, permission checklists, and Cloudflare API token fields.

---

### Visual Reference: Attached Walkthrough Video Breakdown
Use the attached UI walkthrough video as the exact design and layout blueprint (dark-mode developer aesthetic, deep slate/charcoal background, left persistent sidebar, crisp cyan/teal and emerald accents, glassmorphic cards, glowing active states, and clean modal dialogs):

1. **Users Screen (`0:00 – 0:01`):**
   - Clean user directory table with a top-right **"+ Create Approved User"** button (amber/orange primary CTA).
   - Clicking it opens a modal form (Full Name, Email, Password + generate toggle, Role).
   - Upon creation, displays a **User Created — Shareable Login Link** card with masked password toggle and one-click **Copy** buttons.
2. **Cloudflare Settings & Automated Permissions Checklist (`0:02 – 0:03`):**
   - Input grid for **Account ID**, **AI Gateway ID**, **Admin/Setup API Token** (with eye visibility toggle), and **Runtime API Token**.
   - Prominent cyan **"Check Permissions & Verify Setup"** button.
   - Real-time **Automated Permissions Checklist** displaying green checkmarks (✓) for:
     - Cloudflare API Token Valid
     - Cloudflare Account ID Verified
     - AI Gateway – Read / List Access
     - AI Gateway – Edit / Write Access
     - Account Secrets Store – Edit Access
     - AI Gateway – Run Access
3. **User Account Key Approvals + AI Agent Side Drawer (`0:04 – 0:05`):**
   - Table listing user-submitted relay keys (User account, Key alias, Masked key `sk-relay-***4x92`, and amber `Pending Admin Approval` badge).
   - Clicking the cyan **"Approve Key Connection"** button slides open the right-side **Gemini AI Agent** drawer showing live step-by-step orchestration logs (*"Initializing BYOK connection... Storing Relay Key in Secrets Store... Binding key to AI Gateway..."*) and flips the status to emerald **`Connected & Active`**.
4. **Channels & Bulk Key Management (`0:06 – 0:07`):**
   - Left column lists selectable project/environment channel cards (`Production API`, `Staging Environment`, `Client-Project-X`, `Research Lab`).
   - Top **Model Selector** dropdown featuring Gemini 4 models (`Gemini 4 Carbon`, `Gemini 4 Neon`, `Gemini 4 Hydrogen`, `Gemini 3.8 Flash`, `Gemini 3.5 Flash-Lite`, `Gemini 3.1 Pro`).
   - Dense **Channel Keys** grid showing key count badge (`42 Keys Active`), a cyan **"Bulk Import Keys"** button, masked key values (`sk-***...`), and status pills.
5. **Usage & Consumption Dashboard (`0:08 – 0:09`):**
   - Three top KPI cards: **Total Requests**, **Total Tokens Used**, and **Estimated Cost**.
   - Smooth cyan-to-violet gradient **Daily Token Consumption & Cost** area chart with interactive hover tooltips (date, tokens, dollar cost).
   - Side-by-side horizontal progress bar breakdowns for **Usage by Channel** and **Usage by Model**.

---

### 1. First-User = Super Admin Authentication & Closed Signup
- On first launch (when the `user_roles` table is empty), allow a single account to sign up/log in.
- Automatically assign the **very first email address** that logs in the `super_admin` role in the database.
- Immediately after the first `super_admin` exists, **lock down public registration** (hide/disable the sign-up form and block public signups via a database trigger/Edge Function). Only accounts created by the `super_admin` can log in.
- Enforce strict Row Level Security (RLS):
  - Only `super_admin` can view or modify master Cloudflare credentials, run permission audits, create/manage users, or approve user-submitted relay keys.
  - Standard approved users can view their own white-labeled usage/consumption stats, create Channels with multiple API keys, select Gemini models, watch the embedded platform walkthrough video, and submit relay keys for admin approval.

### 2. Super Admin Ability #1: Create Accounts + Shareable Access Link
- Add a **Users** page in the sidebar visible **only** to the `super_admin`.
- Include a **"Create Approved User"** form where the `super_admin` enters:
  - Full Name
  - Email Address
  - Password (with a "Generate Strong Password" button)
  - Role (`user` or `admin`)
- Connect this form to a Supabase Edge Function (`admin-create-user`) using the Service Role Key so the `super_admin` stays logged in.
- Immediately after creation, display a **Shareable Access Card** with a one-click **"Copy Login Details"** button containing:
  - The app's live **Website Login Link** (e.g., `https://<app-domain>/login`)
  - The user's **Email**
  - The user's **Password**
- *(Keep the Shareable Access Card completely white-labeled—no mention of Cloudflare.)*
- Display a table of all approved users showing Name, Email, Role, Status (Active/Suspended), Pending Key Requests count, Date Created, and actions to deactivate/delete access or view their submitted keys.

### 3. Super Admin Ability #2 & #3: Cloudflare Settings & Automated Permission Checker
- Add a **Settings → Cloudflare Configuration** page visible **only** to the `super_admin`.
- Provide secure input fields stored only in a protected backend table (masked after saving so raw tokens are never exposed back to the browser):
  - **Cloudflare Account ID**
  - **AI Gateway ID (slug)**
  - **Cloudflare Admin/Setup API Token**
  - **Cloudflare Runtime API Token** (optional separate token for inference)
  - **Default Custom Relay HTTPS Base URL** & **Provider Slug**
- Add a **"Check Permissions & Verify Setup"** button that triggers a Supabase Edge Function (`verify-cloudflare-config`).
- Display a real-time **Permissions Checklist** that puts a clear **green tick (✓)** next to every enabled/verified permission, a **red X (✗)** with a plain-English fix hint next to anything missing, and a spinner while checking:
  - [ ] Cloudflare API Token Valid & Active
  - [ ] Cloudflare Account ID Verified
  - [ ] AI Gateway – Read / List Permission
  - [ ] AI Gateway – Edit / Write Permission (Gateways & Custom Providers)
  - [ ] Account Secrets Store – Edit Permission (BYOK Storage)
  - [ ] AI Gateway – Run Permission (Authenticated Requests)
  - [ ] Custom Relay Provider Registered & Reachable (HTTPS)
  - [ ] BYOK Relay Key Linked to Gateway

### 4. Relay Key Submission & Admin Approval Workflow (AI Agent Auto-Connect)
- **User Side (Submitting a Relay Key — White-Labeled):**
  - When a non-admin user adds a relay API key (plus its HTTPS Base URL and Provider/Key Name) to their account or inside a Channel, save it with status **`Pending Admin Approval`**.
  - Immediately show a clear white-labeled notification/banner to the user: *"Your API key has been submitted. Please wait for Admin approval before it is activated on the AI Gateway."* (Never mention Cloudflare.)
- **Admin Side (Credential Settings → Pending Key Approvals):**
  - Inside **Settings → Cloudflare Configuration** (under a **"User Account Key Approvals"** section), allow the `super_admin` to **select any user account they created** and view all relay keys submitted by that user.
  - Next to every pending key, display an **"Approve Key Connection"** button (and a "Reject" button).
  - When the `super_admin` clicks **"Approve Key Connection"**, the backend must automatically:
    1. Verify that the connected Cloudflare account is enabled with all required permissions (green ticks).
    2. Trigger the **Gemini AI Agent** slide-over drawer and tool workflow to register the Custom Provider (if new), store the approved Relay API Key in Cloudflare Secrets Store (`ai_gateway` scope), and bind it to the AI Gateway.
    3. Update the key's status from `Pending Admin Approval` to **`Connected & Active`** and notify the user in real time inside their dashboard (white-labeled message: *"Your key is now connected and active."*).
- **Security Rule:** Never pass raw Cloudflare API tokens or raw Relay API keys into the Gemini prompt or chat history. The AI agent receives only metadata (account ID, provider slug, key alias, permission booleans, and sanitized API status codes) while the Edge Function securely writes the raw key to Cloudflare.

### 5. Channels & Bulk Multi-Key Management (Available to Users & Admin)
- Create a **Channels** page matching the video layout where users can create and organize **unlimited custom channels** (e.g., by project, client, environment, or model group).
- Inside each Channel, allow users to add a **large number of API keys** (both one-by-one and via a **"Bulk Import Keys"** textarea/CSV uploader supporting dozens or hundreds of keys at once).
- For every key inside a channel, store and display: Key Alias/Label, Masked Key Value (`sk-...xxxx`), Relay Base URL, Assigned Model, Approval Status (`Pending Admin Approval` / `Connected & Active` / `Rejected`), and Consumption Stats.
- Support search, filtering by status, and pagination so channels with large numbers of keys stay fast and easy to manage.

### 6. Model Selector: Gemini 4 & Other Gemini Models
- Provide a clean **Model Selector** dropdown available inside the AI Agent chat, Channel settings, and test-connection tools so users can freely choose their preferred model, including:
  - **Gemini 4 Models:** `gemini-4-carbon`, `gemini-4-neon`, `gemini-4-hydrogen`, `gemini-helium`
  - **Other Gemini Models:** `gemini-3.8-flash`, `gemini-3.5-flash-lite`, `gemini-3.1-pro` (preview)
  - Plus a custom model ID input field in case the user's relay supports additional models.

### 7. White-Labeled Consumption & Usage Analytics (Pulled from Admin's Cloudflare Account)
- Create a **Usage & Consumption** dashboard matching the video layout visible to **both** the `super_admin` and **non-admin approved users**.
- Connect to a Supabase Edge Function (`fetch-gateway-usage`) that **always pulls telemetry from the Admin's connected Cloudflare AI Gateway** behind the scenes, sanitizes the payload (stripping all Cloudflare headers, URLs, and vendor names before returning to non-admin users), and displays:
  - **Total Requests** consumed through the AI Gateway
  - **Total Tokens Used** (Input tokens, Output tokens, Cached tokens)
  - **Estimated Cost / Amount Consumed**
  - **Breakdown by Channel, Key Alias, and Selected Model**
  - Interactive gradient area charts showing daily/weekly consumption trends.
- Ensure non-admin users only see the consumption metrics belonging to their own account and channels, labeled cleanly as **"Platform Usage & Consumption"** (while `super_admin` can view global Cloudflare totals and filter by any user).

### 8. Embedded System Walkthrough Video
- Add a **"System Guide / Video Walkthrough"** section on the **Overview** page (and accessible via a **"Watch Guide"** button in the sidebar header) that embeds the attached walkthrough video cleanly inside a responsive video player card.
- Allow the `super_admin` to upload or paste/update the hosted video URL (e.g., MP4 or embed link stored in app settings / Supabase Storage) so it plays seamlessly inside the app for both admin and approved users.

### 9. Built-in Gemini AI Agent (Lovable AI)
- Create a slide-over **AI Agent** drawer and full chat view powered by Lovable's built-in Gemini AI via a Supabase Edge Function, respecting the user's selected model from the **Model Selector**.
- **Role-Aware System Prompt:**
  - When talking to **`super_admin`**, the agent can inspect Cloudflare permission checklist results, guide fixes for red (✗) items, and execute post-approval Cloudflare key connections.
  - When talking to a **non-admin `user`**, the agent operates strictly in **white-label mode** and must never mention Cloudflare, Secrets Store, or underlying infrastructure—referring only to the platform's "AI Gateway" and "Secure Key Vault".
- Give the Gemini agent tool/assistant capabilities to:
  1. Inspect the latest permission checklist results (`super_admin` only).
  2. Automatically execute the post-approval key connection workflow when the `super_admin` clicks **"Approve Key Connection"**.
  3. Validate relay HTTPS Base URLs, suggest clean provider slugs/aliases, and run lightweight test pings.

### 10. UI, Layout & Sidebar Navigation
- Use a clean, modern dark/light dashboard layout with role-based sidebar navigation matching the video:
  - **Overview**
    - *Admin view:* Gateway Status, Verified Permissions count (`8/8 Ticks`), Global Consumption summary, Active Channels & Keys, Current Role, and **System Walkthrough Video**.
    - *User view:* Gateway Status (`Active`), Personal Usage Summary, Active Channels & Keys, and **System Walkthrough Video** *(zero mention of Cloudflare)*.
  - **AI Agent** (with Gemini 4 / Gemini model selector)
  - **Channels** (create channels + add/bulk-import large numbers of API keys)
  - **Usage & Consumption** (white-labeled for users; Cloudflare-attributed for Admin)
  - **Users** *(Super Admin only — create accounts + copy shareable website login link & credentials)*
  - **Cloudflare Settings** *(Super Admin only — credentials, green-tick permission checker, video URL setting, and User Account Key Approvals)*