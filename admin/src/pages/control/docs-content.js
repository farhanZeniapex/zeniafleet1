// Guides shown in the ZeniaFleets Control Center (Onboarding & docs). Plain data, no JSX.
//
// Menu names, screen names and field labels below are copied from the console
// (admin/src/workspaces.js, the page components and the API). If a label changes
// in the product, change it here too. House style: plain sentences, INR in
// en-IN format, no em dashes or en dashes anywhere; ranges are written "11 to 50".

export const DOCS = [
  /* =====================================================================
     CUSTOMER GUIDES
     ===================================================================== */
  {
    slug: "getting-started",
    title: "Getting started: your first day",
    audience: "customer",
    workspace: "all",
    minutes: 10,
    summary: "Sign in, change your password, add your logo, invite your team and add your first vehicle and driver.",
    sections: [
      {
        h: "Before you start",
        body: [
          "Your ZeniaFleets contact gives you three things: the console address, your sign-in email and a one-time password. The one-time password is shown to our staff only once, so if it is lost we set a new one rather than look it up.",
          "Use a laptop or desktop for the first day. Drivers and guests only ever use their phones, through links, so they need nothing installed.",
        ],
        note: "We will never ask you for your password on WhatsApp, email or a call. If anyone does, do not share it.",
      },
      {
        h: "1. Sign in",
        steps: [
          "Open the console address you were given.",
          "Company / Workspace ID is optional. Leave it blank unless we gave you one.",
          "Type your Login ID / Email and the one-time password.",
          "Type the characters from the CAPTCHA box and press sign in.",
        ],
        note: "Five wrong passwords in 30 minutes lock the account and alert your admins. An admin can unlock it from Enterprise Core > Sign-in security.",
      },
      {
        h: "2. Change your password",
        steps: [
          "Click your name at the top right and choose My profile.",
          "Under Security, type the one-time password in Current password.",
          "Type a new password of at least 8 characters in New password and again in Confirm new.",
          "Add your mobile number in the profile. Alerts such as account lockouts reach admins on this number.",
          "Click Save profile. The page reloads with your new details.",
        ],
      },
      {
        h: "3. Add your logo and support details",
        body: [
          "Your logo and name appear on the sign-in page, in the console and on documents your customers see.",
        ],
        steps: [
          "Go to Enterprise Core > White-label & SaaS. Admins can also reach it from the account menu at the top right.",
          "In the card Logo, name and support, click Upload and choose a PNG, JPG or WebP logo. A wide logo on a transparent background works best.",
          "Fill in Product name, Login tagline, Support email and Support phone.",
          "Check the Live login preview on the right, then click Save branding.",
        ],
      },
      {
        h: "4. Invite your team",
        steps: [
          "Go to Enterprise Core > Roles & Access and click + Add user.",
          "Enter Name, Email (this is their login id) and their 10-digit mobile number.",
          "Pick a role. The role decides which screens they can open. Admin roles have full access.",
          "Set an initial password of at least 8 characters and click save.",
          "Give the password to the person yourself, on a call or in person, and ask them to change it from My profile on first sign-in.",
        ],
        note: "See the guide Roles and team access for what each role should see.",
      },
      {
        h: "5. Add your first vehicle",
        steps: [
          "Go to Enterprise Core > Masters > Vehicle Master. In Fleet Ops the same list opens from Drivers & Vehicles.",
          "Click New Vehicle.",
          "Fill in Registration No., Vehicle category, Model, Ownership (owned or vendor), Seats and City.",
          "If the car belongs to a vendor, pick the Vendor. If the vendor is not listed, use + New beside the field to add them without leaving the form.",
          "Enter Insurance expiry and PUC expiry so the console can warn you before they lapse.",
          "Click Add Vehicle.",
        ],
      },
      {
        h: "6. Add your first driver",
        steps: [
          "Go to Enterprise Core > Masters > Driver Master and click New Driver.",
          "Fill in Driver ID, Name, the 10-digit mobile number, Licence no. and DL expiry.",
          "Pick the Vendor if the driver is not yours, and the Assigned vehicle if he usually drives one car.",
          "Click Add Driver.",
        ],
        note: "The driver's mobile number matters: duty slip links and trip alerts go to it.",
      },
      {
        h: "7. Follow Getting started",
        body: [
          "Getting started sits at the top of the left menu while your setup is open. It is one checklist for every workspace you use, and it ticks itself from your real data: company details and GSTIN, vehicles, drivers, rate cards, clients and so on.",
          "Work down the list. Each step has a Do it button that opens the screen where it is done. Steps marked Optional are first-use steps, such as a first booking or a first bill.",
          "When every required step is done, Getting started leaves the menu by itself. An admin can also hide it earlier. Either way it stays under Setup guide in the account menu, with the short welcome tour you can replay.",
        ],
      },
    ],
  },

  {
    slug: "connect-whatsapp",
    title: "Connect WhatsApp",
    audience: "customer",
    workspace: "all",
    minutes: 12,
    summary: "Send booking confirmations, duty slip links and invoices from your own WhatsApp number through ZeniaOne.",
    sections: [
      {
        h: "How it works",
        body: [
          "ZeniaFleets sends WhatsApp through ZeniaOne, Zenia's WhatsApp Cloud platform. Messages go out from your own business number, and replies land in your ZeniaOne inbox next to the message that prompted them.",
          "WhatsApp only lets a business start a conversation with a Meta-approved template. Free text is allowed only within 24 hours of the customer's last message. So every automatic message in ZeniaFleets is tied to an approved template.",
        ],
      },
      {
        h: "What you need first",
        body: [
          "A ZeniaOne workspace with your business number connected. If you do not have one yet, your onboarding team sets it up with you on a call.",
          "An API key from that ZeniaOne workspace. It starts with zk_. Create it yourself in ZeniaOne and keep it private.",
          "Approved message templates in ZeniaOne for the messages you want to send, such as booking confirmation, driver details, duty slip link and invoice.",
        ],
      },
      {
        h: "1. Add the provider",
        steps: [
          "Go to Enterprise Core > Notification Center and open the Providers tab.",
          "On the WhatsApp card, click Configure.",
          "Set Driver to ZeniaChat (Zenia WhatsApp Cloud).",
          "Leave ZeniaChat URL blank unless your onboarding team gave you a different one.",
          "Leave WABA phone blank to use your workspace's default number. Fill it only if your ZeniaOne workspace has more than one number.",
          "Paste your key into ZeniaChat API key (zk_...). It is sealed on the server and never shown again.",
          "Keep Mode on Dry run for now and click Save.",
          "Click Test connection on the WhatsApp card. A green result means the key works.",
        ],
        note: "Type the key yourself. Never send it to anyone on WhatsApp or email, including us.",
      },
      {
        h: "2. Bind each message to an approved template",
        steps: [
          "Open the Templates tab and set the channel filter to WhatsApp.",
          "Click Edit on a message, for example the booking confirmation.",
          "Scroll to WhatsApp template binding. It lists your approved ZeniaOne templates and how many parameters each one has.",
          "Click Bind on a template whose parameter count matches the number shown for this message. A mismatch is shown in amber, and Meta rejects those sends.",
          "Repeat for each message you want to send on WhatsApp.",
        ],
      },
      {
        h: "3. Send a test",
        steps: [
          "In the same template window, go to Send a test.",
          "Type your own mobile number and click Send test.",
          "In Dry run you will see a note that the message was rendered and logged but not sent. Open the Outbox tab to read exactly what would have gone out.",
        ],
      },
      {
        h: "What dry run means",
        body: [
          "Every channel starts in Dry run. Messages are built, logged in the Outbox with the status Dry run, and nothing reaches anyone. The top of the Notification Center says Dry run, nothing is being sent, so it is never a surprise.",
          "Use dry run while you set up and train staff. You can read every message in the Outbox and fix wording without embarrassing yourself in front of a client.",
        ],
      },
      {
        h: "4. Go live",
        steps: [
          "On the Providers tab, click Configure on WhatsApp.",
          "Change Mode to Live, actually deliver, and click Save. Only a master admin can do this.",
          "Send one more test to your own number from a template and check it arrives on your phone.",
          "On the Events tab, check that the events you want (for example booking confirmed, driver assigned) are switched on for WhatsApp.",
          "On the Team tab, add a mobile number for every staff member who should get internal alerts. Anyone without a number is skipped and the Outbox says so.",
        ],
        note: "If a customer asks to stop messages, add their number on the Opt-outs tab. It is checked before every send.",
      },
      {
        h: "When a message fails",
        body: [
          "Open the Outbox, filter by Failed and click the message. The reason is shown in plain words, for example that a template is not approved, the 24 hour window is closed, or the number of variables does not match. Fix the cause, then retry from the message.",
        ],
      },
    ],
  },

  {
    slug: "connect-sms",
    title: "Connect SMS",
    audience: "customer",
    workspace: "all",
    minutes: 10,
    summary: "Send transactional SMS through 2Factor or another gateway, with the DLT sender ID and templates India requires.",
    sections: [
      {
        h: "The rule in India: DLT",
        body: [
          "Every business SMS in India must use a sender ID (header) and a content template registered on a DLT portal run by the telecom operators. If the text does not match a registered template, operators block it. That is why ZeniaFleets will not send free-text SMS: each SMS message must be tied to a DLT template.",
          "If you already send OTP or booking SMS today, you probably have a DLT registration. Reuse it.",
        ],
      },
      {
        h: "1. Get your DLT details ready",
        steps: [
          "Register your business as a Principal Entity on any operator's DLT portal, if you have not already.",
          "Register a sender ID (header) for transactional messages, for example ABCTRV.",
          "Register a content template for each SMS you want to send. Mark the changing parts as variables, for example the trip date, the driver's name and the car number.",
          "Link your DLT entity to your SMS gateway as the gateway instructs.",
        ],
      },
      {
        h: "2. Connect 2Factor",
        steps: [
          "Create an account at 2Factor and copy your API key from their dashboard.",
          "Add your approved DLT templates in 2Factor and note the template name they give each one.",
          "In ZeniaFleets go to Enterprise Core > Notification Center > Providers and click Configure on the SMS card.",
          "Set Driver to 2Factor.in (SMS).",
          "Type your DLT header in Sender ID (DLT header, e.g. PULPIT).",
          "Leave API base blank.",
          "Paste your key into 2Factor API key. It is sealed and never shown again.",
          "Keep Mode on Dry run and click Save, then click Test connection.",
        ],
      },
      {
        h: "3. Match messages to DLT templates",
        body: [
          "Each SMS message in ZeniaFleets must be bound to its DLT template name, and its variables must be in the same order as the template's variables. Send your onboarding team the list of your DLT template names and what each one is for. They bind them to the right messages with you on a call.",
        ],
        note: "Until an SMS message is bound, its sends are refused and the Outbox shows why. Nothing is dropped silently.",
      },
      {
        h: "Using another gateway",
        body: [
          "If you use another SMS gateway, set Driver to Generic HTTP (Interakt / 11za / SMS gateway). Fill in Endpoint URL, Method, Headers (JSON), Body template (JSON) and Message id field in the response, and paste the gateway's key into API token.",
          "In the headers and body you can use placeholders: {{to}} for the number, {{body}} for the text, {{template_name}} for the DLT template, {{var1}}, {{var2}} and so on for the variables, and {{secret}} for your API token. The token is filled in at send time and never stored in the request log.",
          "Ask your gateway for their API format and copy it field by field. Your onboarding team can check it with you on a screen share.",
        ],
      },
      {
        h: "4. Test and go live",
        steps: [
          "Open the Templates tab, filter to SMS, click Edit on a bound message and use Send a test with your own number.",
          "Check the Outbox. In Dry run it says the message was logged but not sent.",
          "When the wording is right, open Configure on the SMS card, set Mode to Live and save.",
          "Send one more test and confirm it reaches your phone.",
        ],
      },
    ],
  },

  {
    slug: "connect-email",
    title: "Connect email",
    audience: "customer",
    workspace: "all",
    minutes: 8,
    summary: "Send emails from your own mailbox using SMTP with Zoho Mail or Google Workspace and an app password.",
    sections: [
      {
        h: "Pick the mailbox",
        body: [
          "Emails go out from the mailbox you connect, so use a shared business address such as bookings@yourcompany.com rather than a person's own inbox.",
          "Most mail providers no longer accept your normal password from other software. You create an app password for ZeniaFleets instead. It only works for sending mail and you can cancel it at any time without changing your real password.",
        ],
      },
      {
        h: "Zoho Mail",
        steps: [
          "Sign in to Zoho Mail as the sending mailbox. Open your Zoho account's Security settings and create an app-specific password named ZeniaFleets. Copy it.",
          "SMTP host: smtp.zoho.in if your Zoho account is on the India data centre (you sign in at zoho.in), otherwise smtp.zoho.com.",
          "Port 465 with Implicit TLS (port 465) ticked, or port 587 with it unticked.",
          "Username: the full email address.",
        ],
      },
      {
        h: "Google Workspace",
        steps: [
          "Turn on 2-Step Verification for the sending account. App passwords need it.",
          "In the Google Account's Security page, create an app password named ZeniaFleets and copy the 16 characters.",
          "SMTP host: smtp.gmail.com.",
          "Port 587 with Implicit TLS unticked, or port 465 with it ticked.",
          "Username: the full email address.",
        ],
        note: "If App passwords is missing, your Workspace admin may have turned it off for your organisation. Ask them to allow it for this account.",
      },
      {
        h: "Enter it in ZeniaFleets",
        steps: [
          "Go to Enterprise Core > Notification Center > Providers and click Configure on the Email card.",
          "Set Driver to SMTP (email).",
          "Fill in SMTP host, Port, the Implicit TLS (port 465) tick box and Username as above.",
          "Paste the app password into SMTP password. It is sealed and never shown again.",
          "Keep Mode on Dry run and click Save.",
          "Click Test connection.",
        ],
        note: "Test connection only checks that the mail server answers. It does not check the password. Always send a real test as below.",
      },
      {
        h: "Send a test, then go live",
        steps: [
          "Open the Templates tab, filter to Email and click Edit on a message.",
          "Check the Subject and Body. Use Insert a variable to add fields such as the trip date.",
          "Under Send a test, type your own email address and click Send test.",
          "Set Mode to Live on the Email card, save, and send one more test. If it does not arrive, check spam, then open the Outbox to see the error from the mail server.",
        ],
      },
    ],
  },

  {
    slug: "digital-duty-slips",
    title: "Digital duty slips",
    audience: "customer",
    workspace: "corporate",
    minutes: 8,
    summary: "How the driver fills the slip, how the guest signs it on the driver's phone, what the office sees and why corporate clients pay faster.",
    sections: [
      {
        h: "Why it matters",
        body: [
          "A corporate client's accounts team will not pass a car-hire bill without a signed duty slip. Paper slips get lost, arrive late or carry figures nobody can check. The digital slip carries odometer photos with time and location, receipts for toll and parking, and the guest's own signature, and it reaches the office the moment the trip ends.",
          "You bill the same day with proof attached, so there is less back and forth and payment comes sooner.",
        ],
      },
      {
        h: "What the driver does",
        body: [
          "When a trip is allotted in Corporate > Booking Management, the driver receives a duty slip link on his phone (on WhatsApp once it is connected). He needs no app and no login.",
        ],
        steps: [
          "Open the link. It records the time and location.",
          "Start duty: type the start odometer reading and take a photo of the meter. The photo is stamped with time and GPS.",
          "At the end: type the end odometer reading and photograph it again.",
          "For a multi-day duty, end each day and use Add day for the next day, or Finish & hand off on the last day.",
          "Enter toll, parking and other charges, and photograph each receipt.",
          "Tap Hand phone to guest.",
        ],
      },
      {
        h: "What the guest does",
        steps: [
          "The guest sees start km, end km, total km and each extra charge with the total.",
          "The guest rates the driver and the ride and can add a note.",
          "Under Authorise this duty slip, the guest signs with a finger on the screen.",
          "The guest taps Submit & confirm. The slip is now locked and cannot be changed from the phone.",
        ],
        note: "The OTP to mobile option on the slip is not switched on yet. Guests sign on screen for now.",
      },
      {
        h: "What the office sees",
        body: [
          "The trip moves to awaiting slip in Booking Management with the readings, photos, receipts, rating and signature. You can preview the driver's slip at any time from the trip.",
          "If something needs correcting, use Edit duty slip on the trip. Closing the trip re-prices it on the actual kilometres from the slip, using the client's rate card.",
          "No receipt, no charge: at billing, a toll, parking or other charge without a receipt photo is removed automatically and noted on the trip. If the driver forgot the photo, the office can upload the receipt on the trip before billing.",
        ],
      },
      {
        h: "Sending the bill",
        steps: [
          "Open the trip and choose Bill to client.",
          "Generate the bill if it is not billed yet.",
          "Click Tax invoice + duty slip to see the PDF the client will get: odometer photos, start and end places, the guest's signature and the fare line by line. Duty slip only gives the slip on its own.",
          "Click Send to client. It goes out on the channels you set in the Notification Center.",
        ],
      },
    ],
  },

  {
    slug: "import-your-data",
    title: "Import your data",
    audience: "customer",
    workspace: "all",
    minutes: 10,
    summary: "Bring in vehicles, drivers, vendors, clients and rate cards, and what to send the onboarding team in Excel.",
    sections: [
      {
        h: "Two ways in",
        body: [
          "Small fleets can type records in directly from Enterprise Core > Masters. Add one vehicle and one driver by hand first anyway, so you see the fields.",
          "For more than about 20 records, send us an Excel file and the onboarding team loads it for you. Employee lists for Employee Transport can be pasted in yourself (see the end of this guide).",
        ],
      },
      {
        h: "How to prepare the Excel file",
        steps: [
          "One sheet per type: Vehicles, Drivers, Vendors, Clients, Rate cards.",
          "Row 1 holds the column names below. One row per record. No merged cells, no colours carrying meaning, no totals rows.",
          "Dates as DD-MM-YYYY. Mobile numbers as 10 digits without +91 or spaces.",
          "Use the same spelling for a vendor or vehicle category everywhere, so records link up.",
          "Leave a cell blank if you do not know it. Do not type NA or a dash.",
          "Email the file to your onboarding contact. Do not post it in a WhatsApp group.",
        ],
        note: "Do not include Aadhaar numbers, bank passwords or card numbers. We do not need them.",
      },
      {
        h: "Columns per sheet",
        body: [
          "Vehicles: Registration No., Vehicle category (for example Hatchback, Sedan, SUV), Model, Ownership (owned or vendor), Vendor name, Seats, City, Fleet, Assigned driver, Insurance expiry, PUC expiry, Status (active, maintenance or retired).",
          "Drivers: Driver ID, Name, Mobile, Licence no., DL expiry, Vendor name, City, Assigned vehicle (registration number), Status (active, on_leave or blocked).",
          "Vendors: Vendor code, Name, Phone, Email, City, Vendor type, GSTIN, PAN, Language, Pay day, Bank name, Bank IFSC.",
          "Clients: Name, Segment (corporate, government and so on), Account code, GSTIN, PAN, Phone, Email, City, Sub-department, Contract reference, Billing cycle, Credit days. If a client has GSTINs in more than one state, list each state and GSTIN.",
        ],
      },
      {
        h: "Rate cards",
        body: [
          "Fleet Ops (your own retail fares, per state and vehicle): one way rate per km, extra km rate, minimum km and driver allowance; round trip rate per km, extra km rate, km per day and driver allowance; GST % and advance %.",
          "Corporate (per client, per state and vehicle class): Airport slabs up to 15 km, 15 to 25 km, 25 to 50 km, and the rate per km beyond 50 km; Rental packages 8 hours or 80 km and 12 hours or 120 km, extra rate per km and per hour; Outstation rate per km, minimum km per day, driver allowance and night charge.",
          "Vehicle Rental (rate plans per class or per car): 12 hour rate, 24 hour rate, extra km, extra hour, extra day, km per day, deposit and GST.",
        ],
      },
      {
        h: "After the import",
        steps: [
          "Open Vehicle Master and Driver Master and spot-check five records against your sheet.",
          "Open Getting started (top of the left menu, or Setup guide in the account menu). The vehicle, driver and rate card steps should now be ticked.",
          "Price one route in Fleet Ops > Fare Simulator, or one corporate booking, and compare it with what you charge today.",
        ],
      },
      {
        h: "Employee Transport: paste your employees yourself",
        steps: [
          "Go to Employee Transport > Employee Master and pick the client at the top.",
          "Click Import CSV.",
          "Paste the rows. The first line must be the header: emp_code, name, gender, phone, department, home_address, home_lat, home_lng.",
          "Import, then check the count shown against your sheet.",
        ],
      },
    ],
  },

  {
    slug: "website-enquiry-form",
    title: "Add an enquiry form to your website",
    audience: "customer",
    workspace: "all",
    minutes: 6,
    summary: "Put a ZeniaFleets enquiry form on your own website so every enquiry lands straight in your console.",
    sections: [
      {
        h: "How it works",
        body: [
          "You paste two lines of code into your website. They show a short enquiry form. When a visitor submits it, the enquiry is filed under your account and your team can call back.",
          "The form uses a website key that belongs to your account. The key only works on the website addresses on its allowed list, so nobody can copy it onto another site and fill your inbox with junk.",
        ],
      },
      {
        h: "1. Ask for a website key",
        steps: [
          "Send your onboarding contact every address the form will live on, for example https://abctravels.in and https://www.abctravels.in.",
          "List the www and non-www versions separately, and http and https separately if you use both. Each must match exactly.",
          "Give only the address: no page path, no trailing slash.",
          "Include your staging or test site if you want to try the form there first.",
          "We create the key and send you the snippet shown in your account.",
        ],
      },
      {
        h: "2. Paste the snippet",
        body: [
          `The snippet looks like this, with your own key in place of zf_pk_...: <div id="zf-enquiry"></div><script src="https://app.zeniafleets.com/widget/v1/enquiry.js?key=zf_pk_..."></script>`,
          "Always copy the exact snippet from your account. Do not retype it and do not change the address in it.",
        ],
        steps: [
          "Open the page where the form should appear, such as Contact or Book a cab.",
          "Paste the snippet where you want the form, in an HTML or custom code block. In WordPress use a Custom HTML block. In Wix or Squarespace use an embed code block.",
          "Publish the page.",
        ],
      },
      {
        h: "3. Test it",
        steps: [
          "Open the published page in a private browser window.",
          "Fill the form with your own name and number and submit it.",
          "Check that the enquiry arrives in your console. For a self-drive rental business it appears in Vehicle Rental > Inquiries with the call clock running.",
          "If the form shows an error, the most common cause is an address missing from the allowed list. Tell your onboarding contact the exact address in the browser bar.",
        ],
        note: "The same number submitting twice within 10 minutes is treated as one enquiry, and very frequent submissions from one visitor are refused, so a test may need a different number if you repeat it quickly.",
      },
      {
        h: "When you change your website",
        body: [
          "If you move to a new domain, ask us to add it to the key's allowed list before you switch, or the form will stop accepting enquiries on the new site. If you think your key is being misused, ask us to turn it off and issue a new one.",
        ],
      },
    ],
  },

  {
    slug: "custom-console-domain",
    title: "Use your own domain for the console",
    audience: "customer",
    workspace: "enterprise_core",
    minutes: 6,
    summary: "Open the console on an address like ops.yourcompany.com with your own brand on the sign-in page.",
    sections: [
      {
        h: "What this does",
        body: [
          "Your staff open the console on your own address instead of ours. The console recognises the address and shows your logo and colours before anyone signs in.",
          "This is separate from your website enquiry form. Your public website stays where it is.",
          "Custom domains come with Enterprise Core Pro or a bundle that includes it. Ask your account contact if you are not sure your plan has it.",
        ],
      },
      {
        h: "1. Pick a subdomain",
        body: [
          "Use a subdomain such as ops.yourcompany.com or fleet.yourcompany.com. Do not use your main website address (yourcompany.com or www.yourcompany.com), or your website will stop working.",
        ],
      },
      {
        h: "2. Add a CNAME record",
        steps: [
          "Sign in where your domain's DNS is managed (GoDaddy, Hostinger, Cloudflare, your web agency and so on).",
          "Add a new record of type CNAME.",
          "Name or Host: the subdomain part only, for example ops.",
          "Value or Points to: the platform host shown in your account. Your onboarding contact confirms it.",
          "Save. If you use Cloudflare, set the record to DNS only (grey cloud) until the certificate is issued.",
        ],
      },
      {
        h: "3. Add the domain in the console",
        steps: [
          "Go to Enterprise Core > White-label & SaaS.",
          "In the Domains card, type the full address in Primary domain, for example ops.yourcompany.com.",
          "Add any other addresses in Additional domains, one per line.",
          "Click Save domains.",
        ],
      },
      {
        h: "4. Certificate",
        body: [
          "The secure certificate (the padlock) can only be issued after your CNAME record is live on the internet. DNS changes usually show within an hour but can take up to 48 hours.",
          "Tell your onboarding contact when the record is added. Once the certificate is issued, open https:// followed by your address and check your logo shows on the sign-in page.",
        ],
        note: "Do not share the new address with your team until it opens with the padlock and no browser warning.",
      },
    ],
  },

  {
    slug: "roles-and-team-access",
    title: "Roles and team access",
    audience: "customer",
    workspace: "enterprise_core",
    minutes: 8,
    summary: "Decide who sees what, add and remove users, and keep sign-in safe with lockout and the sign-in log.",
    sections: [
      {
        h: "How access works",
        body: [
          "Every user has one role. A role is a set of modules it can open, such as Booking Management, Rate Cards or Invoicing. Screens a role cannot open are hidden from that user's menu and refused by the server.",
          "Admin roles always have full access, including users, roles, white-label settings and switching messages to live. Give admin only to the owner and one trusted deputy.",
        ],
      },
      {
        h: "Suggested roles",
        body: [
          "Owner or admin: everything.",
          "Operations desk: bookings, enquiries, allotment, drivers and vehicles, duty slips. No rate cards, no invoices.",
          "Accounts: invoicing, receivables, settlements, finance. Read-only on bookings.",
          "Sales: leads, quotations, calls and visits.",
          "Create these with + New role and tick the modules each needs. Start narrow and add more when someone asks.",
        ],
      },
      {
        h: "Change what a role can open",
        steps: [
          "Go to Enterprise Core > Roles & Access.",
          "Use the workspace filters to narrow the module list.",
          "Click a cell to grant or remove that module for the role.",
          "The change applies on the user's next action. They do not need to sign out.",
        ],
      },
      {
        h: "Add, deactivate or remove a user",
        steps: [
          "Add: click + Add user, enter name, email (the login id), mobile, role and an initial password, then hand the password over yourself.",
          "Change role: pick a new role in the user's row.",
          "Reset password: click Reset password, type a new one and hand it over.",
          "Someone leaving: click Deactivate the same day. Their history stays and they cannot sign in.",
          "Delete only accounts created by mistake. Deactivate is the safe choice.",
        ],
      },
      {
        h: "Sign-in security",
        body: [
          "Enterprise Core > Sign-in security lists every sign-in attempt with time, account, result and IP address.",
          "Five failed attempts in 30 minutes lock the account, and your admins are alerted. If it was your own staff, click Unlock. If you do not recognise the attempts, reset that user's password in Roles & Access instead.",
        ],
        note: "Never share one login between several people. Separate logins tell you who did what.",
      },
    ],
  },

  {
    slug: "going-live-checklist",
    title: "Going live checklist",
    audience: "customer",
    workspace: "all",
    minutes: 6,
    summary: "The checks to finish before your team and your clients depend on ZeniaFleets every day.",
    sections: [
      {
        h: "Company and billing",
        steps: [
          "Company & legal details and GSTIN are complete. They print on every invoice. The Getting started checklist links to the page.",
          "Invoice numbering (prefix and series) is set in Corporate > Invoicing, if you bill corporate clients.",
          "GST rules for toll and parking are set the way your CA advised.",
        ],
      },
      {
        h: "Clean data",
        steps: [
          "Ask your onboarding contact to remove the demo data. Only records loaded as demo are removed. Anything your team added stays.",
          "Check that real vehicles and drivers are all in the masters with their expiry dates.",
          "Set your real rate cards and price two or three common trips to check them.",
        ],
      },
      {
        h: "Messages",
        steps: [
          "WhatsApp, SMS and email providers are set and a test has reached your own phone and inbox.",
          "Each provider you want to use is switched from Dry run to Live.",
          "On the Events tab, only the messages you want are switched on.",
          "Every staff member who gets alerts has a mobile number on the Team tab.",
        ],
      },
      {
        h: "People",
        steps: [
          "Every user has their own login and the right role. Shared logins are removed.",
          "Office staff have done one full trip together: booking, allotment, duty slip, close, bill.",
          "Drivers have opened a duty slip link once with someone from the office beside them.",
          "Everyone knows who to call for help: your own admin first, then ZeniaFleets support.",
        ],
      },
      {
        h: "Switch over",
        steps: [
          "Pick a start date, ideally the 1st of a month so billing is clean.",
          "From that date, every new booking goes into ZeniaFleets. Do not run Excel in parallel for more than two weeks.",
          "Your website enquiry form and custom domain, if you use them, are tested.",
        ],
      },
    ],
  },

  {
    slug: "self-drive-rental-basics",
    title: "Self-drive rental basics",
    audience: "customer",
    workspace: "vehicle_rental",
    minutes: 12,
    summary: "From enquiry to settled invoice: booking, KYC, agreement signed by OTP, handover photos and return.",
    sections: [
      {
        h: "Set up once",
        steps: [
          "Vehicle Rental > Configuration: on Business, set the Booking number prefix, Pricing model, Fuel price and whether you are Inquiry only. On Rules, set Minimum booking, Turnaround buffer, Default deposit and Minimum driver age.",
          "Vehicle Rental > Rate Card: create rate plans with 12 hour and 24 hour rates, extra km, extra hour, extra day, km per day, deposit and GST.",
          "Vehicle Rental > Locations: add your pickup branches.",
          "Vehicle Rental > Onboarding & Compliance: list each car for rental once its photos and papers are in.",
        ],
      },
      {
        h: "Enquiry and booking",
        steps: [
          "Website, app and phone leads land in Vehicle Rental > Inquiries with a call clock running. Call, agree the rate and book.",
          "Or create a booking directly in Reservations with New reservation.",
          "Check the car is free in the Availability Calendar.",
        ],
      },
      {
        h: "KYC",
        steps: [
          "Open Vehicle Rental > Customers and search by mobile, name, PAN or licence number.",
          "Under KYC review, enter the licence number, licence expiry, date of birth and PAN, and upload the documents.",
          "Review the documents and approve or reject the KYC. Only approved customers can be handed a car.",
        ],
        note: "Aadhaar is never stored in full, only a masked reference.",
      },
      {
        h: "Handover",
        body: [
          "Open Vehicle Rental > Handover / Inspection and click Prepare handover on the booking. The five steps must be done in order, and the server checks each one again when you complete the handover.",
        ],
        steps: [
          "Eligibility (KYC, DL, age): must show Cleared. If not, fix KYC on the Customers screen.",
          "Mark ready: click Mark ready for handover.",
          "Rental agreement: click Send code to the renter's phone. The renter reads the code out, you type it and click Sign agreement. The office cannot sign for the renter.",
          "Security deposit: enter the Amount and Method (cash, UPI, card, bank transfer or hold) and click Hold deposit.",
          "Photos, odometer and fuel: upload at least the minimum photo set (front, back, both sides, odometer, fuel gauge, interior, plus any damage), enter the Odometer and Fuel %, then click Complete handover.",
        ],
      },
      {
        h: "Return and settlement",
        steps: [
          "Open Vehicle Rental > Returns & Charges and click Return on the booking.",
          "Enter the Return odometer and Fuel %, upload the return photos and click Record return.",
          "Check the Return charges worked out for you: extra km, fuel adjustment and damages.",
          "Add any cleaning, late, delivery or discount amount under Additional charges.",
          "Click Settle & invoice. The invoice is raised and the deposit is settled against it.",
        ],
      },
      {
        h: "Tracking",
        body: [
          "If your cars have GPS trackers, generate a GPS device key under Configuration > Connections and give it, with the GPS webhook address shown there, to your tracker provider. Cars then appear in Live Tracking > Control Tower. Copy the key before you save, and rotate it if it is ever shared.",
        ],
      },
    ],
  },

  {
    slug: "employee-transport-basics",
    title: "Employee transport basics",
    audience: "customer",
    workspace: "corporate_live",
    minutes: 8,
    summary: "Run daily employee pick-up and drop: employees, rosters, cab allocation, OTP boarding and month-end billing.",
    sections: [
      {
        h: "Pick the client first",
        body: [
          "Most Employee Transport screens have a Client selector at the top. Everything you see and create is for that client.",
        ],
      },
      {
        h: "Daily flow",
        steps: [
          "Employee Master: add employees one by one or with Import CSV. Each needs a home location for routing.",
          "Roster & Shifts: create shifts with + Shift (code, direction, and Night shift if women-safety rules apply). Click Generate roster to roster all active employees on weekdays, skipping anyone on leave, then Publish each day.",
          "Cab Allocation: pick the date, tick employees in Unassigned roster, click Build trip, then Assign the cab source, driver, vehicle and an Escort for night trips, and click Allocate. Then Dispatch.",
          "Dispatcher Tower: Start the trip. In the manifest, mark each employee Board (with their OTP), No-show or Drop. End the trip.",
          "Transport Control Tower: watch live trips, night-safety flags and SOS in one place.",
        ],
      },
      {
        h: "Safety",
        body: [
          "SOS & OTP Boarding lists every panic alert. Acknowledge it at once, call the employee and driver, and resolve it with a note. Night shifts marked as such apply the escort rule at allocation.",
        ],
      },
      {
        h: "Month-end billing",
        steps: [
          "Open Transport Billing and pick the Period (month).",
          "Set the client rate per trip and per km, GST %, and the vendor rate per trip and per km.",
          "Click Run month close. You get the completed trip count, the client invoice with GST and the vendor payout.",
        ],
      },
    ],
  },

  {
    slug: "corporate-travel-basics",
    title: "Corporate travel basics",
    audience: "customer",
    workspace: "corporate",
    minutes: 8,
    summary: "Clients, contracted rate cards, bookings, duty slips and bills that corporate accounts teams accept.",
    sections: [
      {
        h: "Set up",
        steps: [
          "Getting started shows what is left, with Corporate as its own group: invoice numbering, tax rules, clients, rate cards, first booking, first invoice. Company details and GSTIN sit once at the top, under Your company.",
          "Clients & Contracts: add each company you serve with its GSTINs (one per state if needed), contacts, credit terms and billing cycle.",
          "Rate Cards: per client and state, fill Airport slabs, Rental packages and Outstation rates for each vehicle class. Bookings then price themselves.",
        ],
      },
      {
        h: "Daily work",
        steps: [
          "Booking Management: create the booking for the guest. The fare is estimated from the client's rate card.",
          "Allot a driver and vehicle. The confirmation goes to the booker and guest on the channels you have set, with a PDF, and the driver gets the duty slip link.",
          "The driver and guest complete the duty slip on the driver's phone (see Digital duty slips).",
          "Close the trip. It re-prices on the actual kilometres and the receipted toll and parking.",
          "Bill to client: send the tax invoice with the signed duty slip attached.",
        ],
      },
      {
        h: "Useful screens",
        body: [
          "Guests 360 shows every trip and preference for a guest. Invoicing raises proforma and tax invoices from completed trips. Vendor Reconciliation matches what the client paid against what each sub-vendor is owed. Profit Analytics and Margin Register show margin by client and trip.",
        ],
      },
    ],
  },

  {
    slug: "government-contracts-basics",
    title: "Government contracts basics",
    audience: "customer",
    workspace: "gov_contracts",
    minutes: 8,
    summary: "Track tenders to contracts, deploy vehicles and drivers, keep the digital logbook and bill each month.",
    sections: [
      {
        h: "Set up",
        steps: [
          "Getting started lists the steps, with Government Contracts as its own group: departments, a tender, the first contract, vehicles, drivers, the first bill and bank guarantee or FD. Company details and GSTIN sit once at the top, under Your company.",
          "Clients & Departments: add each department or PSU you serve.",
          "Tender Pipeline: record each bid from identified to bid prepared, submitted, and awarded or lost.",
          "Contract Management: when a tender is awarded, create the contract with its rates and terms.",
        ],
      },
      {
        h: "Running a contract",
        steps: [
          "Vehicle Management: deploy vehicles against the contract.",
          "Driver Management: enrol the drivers.",
          "Digital Logbook: each deployed cab gets its own link. The driver fills the day's row on his phone with an odometer photo, and the two signatures are captured on the spot. No login is needed.",
        ],
      },
      {
        h: "Money",
        steps: [
          "Billing & Invoicing: raise the monthly bill from the logbook.",
          "Payments & Recon: match payments received against bills.",
          "Bank Guarantee / FD: record each guarantee or deposit with its expiry so renewals are not missed.",
        ],
      },
    ],
  },

  /* =====================================================================
     INTERNAL PLAYBOOKS (ZeniaFleets staff only)
     ===================================================================== */
  {
    slug: "sales-playbook",
    title: "Sales playbook",
    audience: "internal",
    workspace: "all",
    minutes: 15,
    summary: "Who we sell to, what each pipeline stage means, discovery questions, the 15 minute demo, objections and follow-up.",
    sections: [
      {
        h: "Who we sell to",
        body: [
          "Taxi and cab operators with 5 to 50 cabs, running on Excel, WhatsApp and paper slips. Lead with Fleet Ops or the Operator bundle. Under 5 cabs, offer the free Starter tier.",
          "Travel agencies serving corporate clients, 10 to 100 cabs including vendor cabs. Lead with Corporate and the digital duty slip.",
          "Self-drive rental companies with 10 to 200 cars. Lead with Vehicle Rental or Rental Pro: KYC, agreement by OTP, handover photos.",
          "Employee transport vendors serving IT, BPO and factories, 200 to 5,000 employees. Lead with Employee Transport or the Corporate & ETMS bundle.",
          "Government contract operators on GeM monthly hire, 1 to 20 contracts. Lead with Government Contracts and the digital logbook.",
          "Operators with 50 or more vehicles across several lines of business. Lead with Enterprise.",
        ],
      },
      {
        h: "Pipeline stages and exit criteria",
        body: [
          "Every open lead must have an owner, a next action and a next action date. A lead without a next action is a lost lead nobody has admitted to.",
          "New: the lead exists (website, referral, WhatsApp, inbound call, outbound, event, partner). Exit when we have had a two-way conversation, logged as a call or WhatsApp activity. Target: within 1 working day.",
          "Contacted: we have spoken. Exit when the lead is qualified (segment, fleet size, current tool, decision maker, main pain) and a demo is booked with a date.",
          "Demo: the demo is booked or done. Exit when the decision maker has seen the demo and agreed to a trial or asked for a price.",
          "Trial: Start trial has been run and the lead is linked to the trial account. Exit when the trial is healthy and they ask for a price, or when the trial ends.",
          "Proposal: a quote from the price book has been sent and saved on the lead. Exit on a written yes with payment or a purchase order (Won), or a clear no (Lost).",
          "Won: first invoice paid or order signed, and the account converted to paying. Hand over to onboarding the same day.",
          "Lost: a reason is required (price, chose a competitor, no response, not a fit, timing). Set a next action date 90 days out to check back.",
        ],
      },
      {
        h: "Discovery questions",
        body: [
          "How many vehicles do you run, and how many are your own versus vendor cabs?",
          "Who are your top three clients and how do they want to be billed?",
          "How do you take bookings today, and how does the driver get the trip details?",
          "How do duty slips come back to the office, and how long after the trip?",
          "How many days does a corporate client take to pay, and what holds up payment?",
          "What do you use today: Excel, WhatsApp groups, Tally, Zoho, Indecab or another tool?",
          "Who decides on software, and who will use it every day?",
          "What would make the next three months easier if it were solved?",
        ],
      },
      {
        h: "Demo script: 15 minutes, duty slip first",
        steps: [
          "Minutes 0 to 2: repeat their pain back in their words. Confirm the one thing they most want fixed.",
          "Minutes 2 to 6: the duty slip. On a demo account, allot a corporate trip, open the driver's link on your phone, enter start and end odometer with photos, add a toll receipt, hand the phone over and sign as the guest. Then show the office side: the signed slip and the Tax invoice + duty slip PDF.",
          "Minutes 6 to 9: booking to bill. Create a booking, show it price itself from the rate card, close it on actual km.",
          "Minutes 9 to 11: WhatsApp. Show the confirmation and driver details messages and the Outbox.",
          "Minutes 11 to 13: their own line of business: rental handover with OTP agreement, ETMS roster and OTP boarding, or the government logbook.",
          "Minutes 13 to 15: price and next step. Build the quote from the price book with them, and offer to start the 14 day trial with demo data today.",
        ],
        note: "Always demo on a demo account. Never show another customer's console or data.",
      },
      {
        h: "Objection handling",
        body: [
          "\"Excel and WhatsApp are free.\" Ask what a lost or disputed duty slip costs them and how many days late their corporate payments are. Use their own numbers. Point out that under 5 cabs the Starter tier is free, and Fleet Ops starts at ₹999 a month for 10 cabs.",
          "\"My staff won't use it.\" The driver uses a link, not an app, with no login. The guest signs on the driver's phone. The office screens are lists they already understand. We train the team on a call and start with one client, not the whole business.",
          "\"Is my data safe?\" Each company is a separate account. They type their own WhatsApp, SMS and email keys and those keys are sealed and never shown again. Every sign-in is logged, accounts lock after 5 wrong passwords, and roles control who sees what. We never ask for their passwords.",
          "\"We already use Indecab or another tool.\" Do not run the other product down. Offer to import their vehicles, drivers, clients and rate cards from an Excel export, and run one client on ZeniaFleets in parallel for two weeks. Monthly plans have no long lock-in.",
          "\"It's too expensive.\" Show the annual price (2 months free) and the bundle that fits. Discounts follow the pricing rules; do not offer one before they ask.",
        ],
      },
      {
        h: "Follow-up cadence on WhatsApp",
        steps: [
          "Day 0, after the first contact: thank them, one line on the pain they told you, and two demo slots to choose from.",
          "Day 2: a short screen recording or screenshot of a signed duty slip.",
          "Day 5: a call. If no answer, a WhatsApp asking for a better time.",
          "Day 10: one useful line for their segment, for example how a rental desk handles KYC.",
          "Day 20: ask plainly whether to keep the file open or check back later.",
          "After that: one check-in a month at most.",
        ],
        note: "Log every message as a whatsapp activity on the lead. No more than one message in two days unless they reply. If they say stop, stop and note it.",
      },
    ],
  },

  {
    slug: "pricing-and-quoting",
    title: "Pricing and quoting",
    audience: "internal",
    workspace: "all",
    minutes: 12,
    summary: "The temporary price list, how slabs work, discount rules and worked examples.",
    sections: [
      {
        h: "Rules that apply to every quote",
        body: [
          "All prices are in INR per month and exclude 18% GST. Always say \"plus GST\".",
          "Use the quote calculator on the lead in the Control Center. It uses the live price book, saves the quote on the lead and sets the lead's monthly value. Do not quote from memory; the price book can change.",
          "Units above the included amount are priced slab by slab (graduated). A cab is billed once even if two workspaces use it.",
          "Annual billing: pay for 10 months, get 12 (2 months free).",
          "Trial: 14 days on any paid workspace, no card needed, with demo data.",
        ],
      },
      {
        h: "Price list (temporary)",
        body: [
          "Free Starter: ₹0 for up to 5 cabs, 2 users and 100 trips a month, Fleet Ops only.",
          "Fleet Ops: ₹999 including 10 cabs and 3 users. Cabs 11 to 50: ₹129 each. 51 to 200: ₹99 each. Above 200: ₹79 each.",
          "Corporate: ₹1,499 including 5 corporate clients. Each extra client: ₹199.",
          "Employee Transport: ₹4,999 minimum a month. Per active employee: up to 500 at ₹39, 501 to 2,000 at ₹29, above 2,000 at ₹22. The customer pays the higher of the minimum and the employee total.",
          "Vehicle Rental: ₹1,999 including 10 cars. Cars 11 to 50: ₹179 each. 51 to 200: ₹139 each. Above 200: ₹99 each.",
          "Government Contracts: ₹999 including 1 contract and 5 vehicles. Each extra contract: ₹499. Each extra vehicle on contract: ₹99.",
          "Finance: ₹1,499 including 3 users. Each extra user: ₹199.",
          "Enterprise Core Pro: ₹2,999 (audit log, advanced roles, white-label, custom domain). Basic Enterprise Core is free in every plan.",
        ],
      },
      {
        h: "Bundles",
        body: [
          "Operator (Fleet Ops + Finance): ₹1,999 including 10 cabs and 5 users, then Fleet Ops cab slabs.",
          "Rental Pro (Vehicle Rental + Finance + Enterprise Core Pro): ₹4,499 including 10 cars, then rental car slabs.",
          "Corporate & ETMS (Fleet Ops + Corporate + Employee Transport + Finance): ₹6,999 including 25 cabs, 10 clients and 200 employees.",
          "Enterprise (all seven workspaces, SLA, account manager): from ₹19,999 including 50 cabs, then ₹79 a cab. Annual contract.",
        ],
      },
      {
        h: "Setup fees",
        body: [
          "Self-serve setup: free.",
          "Assisted onboarding: ₹4,999, free on annual plans.",
          "Data migration from Excel: ₹9,999.",
          "On-site or enterprise onboarding: from ₹25,000.",
          "WhatsApp messages, SMS packs, GPS devices and payment gateway fees are passed through at cost plus a margin and are not part of the subscription.",
        ],
      },
      {
        h: "Discount rules",
        body: [
          "You may give up to 10% off the recurring monthly fee without approval. Log the discount and the reason on the lead.",
          "Anything above 10%, any waiver of migration or on-site fees, or any free months beyond the annual 2 months needs the owner's approval before you send it.",
          "Discounts never apply to GST or to pass-through costs. Prefer annual billing or a bundle over a discount; both keep the list price intact.",
        ],
      },
      {
        h: "Worked example 1: 25-cab taxi operator, monthly",
        body: [
          "Fleet Ops base ₹999 covers 10 cabs. Cabs 11 to 25 are 15 cabs at ₹129 = ₹1,935. Monthly fee: ₹2,934.",
          "GST at 18%: ₹528. First monthly invoice: ₹3,462.",
          "With assisted onboarding on a monthly plan: ₹4,999 plus ₹900 GST = ₹5,899 more, so the first invoice is ₹9,361. On an annual plan the onboarding is free.",
          "A 10% discount (allowed without approval) makes the monthly fee ₹2,641.",
        ],
      },
      {
        h: "Worked example 2: 80-cab operator wanting accounts too, annual",
        body: [
          "Operator bundle ₹1,999 covers 10 cabs. Cabs 11 to 50: 40 at ₹129 = ₹5,160. Cabs 51 to 80: 30 at ₹99 = ₹2,970. Monthly: ₹10,129.",
          "Bought separately it would be Fleet Ops ₹9,129 plus Finance ₹1,499 = ₹10,628, so the bundle saves ₹499 a month.",
          "Annual: ₹10,129 x 10 = ₹1,01,290. GST ₹18,232. Total ₹1,19,522. Assisted onboarding is free.",
        ],
      },
      {
        h: "Worked example 3: rental, employee transport, government",
        body: [
          "Rental, 30 cars: ₹1,999 plus 20 cars at ₹179 = ₹3,580. Monthly ₹5,579, plus ₹1,004 GST.",
          "Employee transport, 300 active employees: 300 at ₹39 = ₹11,700, above the ₹4,999 minimum, so ₹11,700. With 120 employees the total would be ₹4,680, so the ₹4,999 minimum applies. With 800 employees: 500 at ₹39 = ₹19,500 plus 300 at ₹29 = ₹8,700, total ₹28,200.",
          "Government, 3 contracts and 20 vehicles: ₹999 plus 2 extra contracts at ₹499 = ₹998, plus 15 extra vehicles at ₹99 = ₹1,485. Monthly ₹3,482.",
        ],
      },
    ],
  },

  {
    slug: "trial-to-paid-playbook",
    title: "Trial to paid playbook",
    audience: "internal",
    workspace: "all",
    minutes: 8,
    summary: "The touch points from day 0 to day 14, what a healthy trial looks like, and how to convert.",
    sections: [
      {
        h: "What a healthy trial looks like",
        body: [
          "By day 7 a healthy trial has: the admin signed in within 24 hours, WhatsApp connected, the first duty slip signed by a real guest, 5 or more real trips or bookings, and at least one more team member invited.",
          "Warning signs: no sign-in by day 2, no real vehicle or driver by day 3, no trips by day 7. Act on these the same day; do not wait for day 12.",
          "Check progress on the customer's Onboarding tab in the Control Center. It is computed from their real data.",
        ],
      },
      {
        h: "Touch points",
        steps: [
          "Day 0: run Start trial on the lead, with demo data ticked. Give the admin the one-time password on a call. On the same call, help them sign in, change the password and upload the logo. Agree the three goals: WhatsApp connected, first duty slip signed, 5 trips.",
          "Day 1: check the admin has signed in. Help them add their first real vehicles and drivers. Book a 20 minute WhatsApp connection call.",
          "Day 3: has a real duty slip been signed? If not, do one together on a call with a real trip.",
          "Day 7: mid-trial review with the decision maker. Look at trips, slips and users. Send the quote from the price book and move the lead to Proposal if they are engaged.",
          "Day 12: the trial ends in 2 days. Remind them, resend the quote, offer annual billing (2 months free, assisted onboarding free).",
          "Day 14: convert, or the account drops to the free Starter tier.",
        ],
      },
      {
        h: "Extending a trial",
        body: [
          "Extend only for a concrete blocker, such as waiting for Meta template approval or DLT registration. Extend once, by up to 7 days, and log the reason on the lead. Use Extend trial on the customer page.",
        ],
      },
      {
        h: "Converting",
        steps: [
          "Confirm the final quote with the customer in writing (WhatsApp or email is fine).",
          "On the customer page, use Convert to paying with the saved quote. The quote's monthly amount becomes their subscription fee.",
          "Move the lead to Won.",
          "Raise the first invoice and share it.",
          "Hand over to onboarding the same day with the notes from the trial.",
        ],
      },
      {
        h: "When a trial ends unpaid",
        body: [
          "The account is not locked or deleted. It drops to the free Starter tier: up to 5 cabs, 2 users and 100 trips a month on Fleet Ops. Their data stays. Keep the lead open with a next action 30 days out; many come back once a client asks for proper duty slips.",
        ],
      },
    ],
  },

  {
    slug: "onboarding-playbook",
    title: "Onboarding playbook",
    audience: "internal",
    workspace: "all",
    minutes: 12,
    summary: "Kickoff to go-live: the call agenda, data import, integrations, training, go-live and handover to support.",
    sections: [
      {
        h: "Kickoff call (45 minutes)",
        steps: [
          "Attendees: the owner, the operations head and someone from accounts on their side; the onboarding owner on ours.",
          "Confirm the workspaces they bought and the go-live date. Set the owner and go-live target on the customer's Onboarding tab.",
          "Walk through the onboarding checklist together so they know what done looks like.",
          "Show them Getting started at the top of their console menu: one checklist for all their workspaces, ticked from their real data. Their admin also gets a short welcome tour on first sign-in. It leaves their menu once every required step is done, or when their admin hides it.",
          "Agree the data list: vehicles, drivers, vendors, clients, rate cards. Share the Import your data guide.",
          "Agree who will connect WhatsApp, SMS and email on their side, and book those sessions.",
          "Agree roles: who is admin, who is ops, who is accounts.",
        ],
      },
      {
        h: "Data import",
        steps: [
          "Receive the Excel file by email, never in a WhatsApp group.",
          "Check it against the Import your data columns. Send back one list of problems, not ten messages.",
          "Load it, then spot-check five records of each type with the customer on a screen share.",
          "Price two or three of their common trips and compare with what they charge today.",
        ],
      },
      {
        h: "Workspace setup to agree at kickoff",
        body: [
          "Each customer is a separate account with its own data, users, GSTIN, invoice series and tax rules. Nothing is shared between accounts.",
          "Each account has a vehicle limit, 50 unless another number is set when the account is created. The plan card in their console shows vehicles used against it.",
        ],
        steps: [
          "All workspaces: company legal name, registered address, state, PAN, supplier GSTIN and bank account. They print on every invoice and bill.",
          "Fleet Ops: retail bookings price from state fare cards (airport, local and outstation rates per state). Today the retail fare tables belong to the website company only; for any other customer, Rate Cards answers that retail fare tables are not set up yet, so agree how they will price before you promise it.",
          "Fleet Ops go-live: point their website enquiry form and phone desk at Fleet Ops. Every enquiry lands in the Enquiries queue with its quoted fare.",
          "Corporate: each client can hold several GSTINs, one per state, so every invoice charges CGST and SGST or IGST correctly.",
          "Corporate: invoice numbering is a prefix, a series and a starting number for each document type: tax invoice (INV), proforma (PF), credit note (CN) and debit note (DN).",
          "Corporate: tax rules default to toll and parking as reimbursements with no GST, and other charges with GST. Change them only on the customer's CA's advice.",
          "Government Contracts: add each department or PSU with its own billing GSTIN and address, then the vehicles and drivers with their statutory documents, and the sub-vendors who supply cabs.",
        ],
      },
      {
        h: "Integrations",
        body: [
          "The customer types every key and password themselves, in their own console, while we guide on a screen share. We never type, read out or store their keys.",
          "Order: WhatsApp first (it carries duty slips and confirmations), then email, then SMS (DLT can take days, so start it on day 1). Then their website enquiry form and custom domain if bought.",
          "Keep every channel in Dry run until tests reach the customer's own phone and inbox.",
        ],
      },
      {
        h: "Training",
        steps: [
          "Office staff, 60 minutes: one full trip from booking to bill, on their real data.",
          "Drivers, 10 minutes each or in a group: open a duty slip link, odometer photos, receipts, hand the phone to the guest.",
          "Accounts, 30 minutes: closing trips, no receipt no charge, invoices and sending the bill.",
          "Admin, 20 minutes: Roles & Access, Sign-in security, Notification Center.",
        ],
      },
      {
        h: "Go-live",
        steps: [
          "Remove the demo data from the customer's Demo data tab.",
          "Switch the tested channels to Live with the customer's master admin.",
          "Run the Going live checklist guide with them.",
          "Mark the account live on the Onboarding tab.",
          "Check in daily for the first week.",
        ],
      },
      {
        h: "Handover to support",
        body: [
          "After two clean weeks, write a short handover note on the customer: what they use, who their admin is, open issues, anything unusual in their setup. Introduce support on WhatsApp and stay in the group for one more week.",
        ],
      },
      {
        h: "Checklist steps and how each is detected",
        body: [
          "The checklist on the Onboarding tab ticks itself from the customer's real data. You only set Live by hand.",
          "Admin signed in: a successful console sign-in by one of the customer's users.",
          "Branding: a logo has been uploaded in White-label & SaaS.",
          "WhatsApp, Email, SMS: a provider is configured for that channel in their Notification Center. Check the Integrations tab for whether it is live or still in dry run.",
          "First vehicle and First driver: at least one record in Vehicle Master and Driver Master.",
          "First trip or booking: at least one booking, trip or reservation in any of their workspaces.",
          "First duty slip: a duty slip signed by a guest.",
          "Website connected: a website key that has received at least one enquiry.",
          "Team invited: more than one console user.",
          "Demo cleared: no demo data left on the account.",
          "Live: set by the onboarding owner when the go-live checks are done.",
        ],
      },
    ],
  },

  {
    slug: "demo-accounts",
    title: "Demo accounts and demo data",
    audience: "internal",
    workspace: "all",
    minutes: 6,
    summary: "How to create, load and reset demo data, and why a customer's real data never goes into a demo.",
    sections: [
      {
        h: "Two different things",
        body: [
          "A demo account is a customer record with the account type demo. It is ours, used on sales calls, and never billed.",
          "Demo data is a sample fleet loaded into any account: vehicles, drivers, clients, trips. Trials start with it so the customer sees a working console on day one. Every demo row is recorded in a demo batch, so it can be removed cleanly later.",
        ],
      },
      {
        h: "Create a demo account",
        steps: [
          "Create the customer in the Control Center and set the account type to demo.",
          "Use a made-up company name that is clearly a demo, for example Demo Travels Ahmedabad.",
          "Open the Demo data tab, tick the workspaces you will show and load the demo data.",
          "Keep its WhatsApp, SMS and email in Dry run. Test sends go only to your own number.",
        ],
      },
      {
        h: "Load demo data into a trial",
        body: [
          "Tick demo data when you run Start trial on a lead, or load it later from the customer's Demo data tab for the workspaces they are trying.",
          "Loading is refused on a paying account unless you force it. Never force it without the customer's written agreement.",
        ],
      },
      {
        h: "Reset or remove",
        steps: [
          "To reset a demo account before a call: remove the demo data, then load it again.",
          "Before a customer goes live: remove the demo data from their Demo data tab.",
          "Removal deletes only rows recorded in demo batches. Anything the customer added themselves stays.",
        ],
      },
      {
        h: "Never use real customer data",
        body: [
          "Do not copy a customer's vehicles, drivers, clients, phone numbers, GSTINs or invoices into a demo, even with names changed. Do not demo from a customer's console, even a friendly one. Do not screenshot one customer's data for another. Use the demo account and nothing else.",
        ],
      },
    ],
  },

  {
    slug: "security-and-data-handling",
    title: "Security and data handling",
    audience: "internal",
    workspace: "all",
    minutes: 6,
    summary: "Passwords, API keys, one-time admin passwords, and the difference between suspending and cancelling an account.",
    sections: [
      {
        h: "Passwords",
        body: [
          "Never ask a customer for their password, on WhatsApp, email or a call. If they need help inside their console, they share their screen and click while you guide.",
          "If a customer sends you a password or an API key in chat, tell them to change it now, ask them to delete the message, and delete it on your side too.",
        ],
      },
      {
        h: "API keys and integration secrets",
        body: [
          "Customers type their own WhatsApp, SMS, email and maps keys in their own console. Keys are sealed on the server and never shown again, to them or to us.",
          "We never type a customer's key, keep it in a note or spreadsheet, or forward it to a colleague. If a key may have leaked, the customer rotates it at the provider and pastes the new one.",
        ],
      },
      {
        h: "One-time admin passwords",
        body: [
          "Start trial creates the first admin with a one-time password. It is shown once, to you, and never stored in plain text. If you lose it before handing it over, set a new one; nobody can look it up.",
          "Give it to the named admin only, preferably on a call. If it must be written, send it in a direct message to that person alone, never in a group, and not in the same message as the login email. Stay on the line while they sign in and change it from My profile.",
        ],
      },
      {
        h: "Customer data",
        body: [
          "Customer data stays in their account. Excel imports come by email and are deleted from your laptop once loaded.",
          "Never collect full Aadhaar numbers. Rental KYC keeps only a masked reference.",
          "Share a customer's data only with that customer's own staff.",
          "Use your own Control Center login. Never share it, and lock your screen when you step away.",
        ],
      },
      {
        h: "Suspend versus cancel",
        body: [
          "Suspend: a temporary stop, for example a long-unpaid invoice or suspected misuse. The customer's users cannot sign in and see a clear message. Their data and settings stay and the account can be set active again in one step. Tell the customer before you suspend, except for misuse.",
          "Cancel: the customer has ended the subscription. Billing stops. Record who asked and when, in writing. Agree with the owner what happens to their data before anything is removed.",
          "A trial that ends unpaid is neither: it drops to the free Starter tier.",
        ],
        note: "Suspend and cancel are logged with your name. Never use them to put pressure on a customer during a pricing discussion.",
      },
    ],
  },
];
