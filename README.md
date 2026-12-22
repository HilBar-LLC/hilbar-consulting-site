# HilBar website

This is the source for [hilbar.llc](https://hilbar.llc). It is a static Astro site. GitHub Pages serves it. A push to `main` starts a deploy.

## Commands

| Command | Action |
| :-- | :-- |
| `npm ci` | Install the dependencies |
| `npm run dev` | Start the local server on port 4321 |
| `npm run check` | Check the types |
| `npm test` | Test the contact endpoint |
| `npm run build` | Build the site into `dist/` |

## Iceberg scene

One WebGL canvas is behind each page. It uses no libraries.

- `src/scripts/berg-geometry.ts` makes the ice. The tip has the same outline as the logo.
- `src/scripts/berg-shaders.ts` draws the sky, the water, the ice, and the coral line.
- `src/scripts/berg.ts` moves the camera when the page scrolls.

Each section sets its camera position in a `data-cam` attribute. The `Stop` type in `berg.ts` describes the values.

The scene stops when the visitor selects "Pause motion" or asks the system for reduced motion. Each section then has one still view. If WebGL is not available, the page shows the still images `public/still-hero.webp` and `public/still-berg.webp`. Make new still images when you change the hero or the diagram.

On phones the diagram is a list. `berg.ts` and `global.css` have the same media query for this. Change them together.

## Icons

`public/favicon.svg` is the source for all icons. The favicon files have a transparent background. The app icons show the same mark on `#061f2e`. Make the PNG and ICO files again when you change the SVG file.

## Contact form

The form sends each message to the endpoint in `PUBLIC_CONTACT_ENDPOINT`. If the endpoint is not set, or if it has a server or network failure, the form sends the message to Formspree. Each message has a reference. If two messages have the same reference, they are copies.

The endpoint is a Cloudflare Worker in `worker/`. It uses Microsoft Graph to send mail from `info@hilbar.llc` to `info@hilbar.llc`. The message goes through Cloudflare, then Microsoft 365. The visitor's address is the reply-to address.

The privacy note above the button has one text for each configuration. The build selects the text. If you change where the messages go, change the note in `src/pages/contact.astro`.

### Set up the endpoint

You must be an administrator of the Microsoft 365 tenant.

1. In the Microsoft Entra admin center, register an application. Create a client secret. Do not add the `Mail.Send` permission in Entra. That permission gives access to all mailboxes.
2. Open the application in **Enterprise applications**. Copy the application ID and the object ID from that page.
3. In Exchange Online PowerShell, let the application send only from `info@hilbar.llc`:

   ```powershell
   Connect-ExchangeOnline
   New-ServicePrincipal -AppId <application-id> -ObjectId <object-id> -DisplayName "HilBar contact form"
   New-ManagementScope -Name "Contact form mailbox" -RecipientRestrictionFilter "PrimarySmtpAddress -eq 'info@hilbar.llc'"
   New-ManagementRoleAssignment -App <application-id> -Role "Application Mail.Send" -CustomResourceScope "Contact form mailbox"
   Test-ServicePrincipalAuthorization -Identity <application-id> -Resource info@hilbar.llc
   ```

   The test must show `InScope: True`. The permission can take 2 hours to start.
4. Deploy the Worker:

   ```bash
   cd worker
   npx wrangler deploy
   npx wrangler secret put TENANT_ID
   npx wrangler secret put CLIENT_ID
   npx wrangler secret put CLIENT_SECRET
   ```

5. In the GitHub repository settings, add the Actions variable `PUBLIC_CONTACT_ENDPOINT`. Set it to the Worker URL. Run the deploy workflow.
6. Send a test message from the website. Make sure that it arrives in the inbox.

Replace the client secret before it expires. When it expires, the form uses Formspree.

### Improve mail delivery for the domain

1. In the Microsoft Defender portal, turn on DKIM for `hilbar.llc`. Add the two CNAME records that the portal shows.
2. Add a TXT record for `_dmarc.hilbar.llc` with the value `v=DMARC1; p=none; rua=mailto:info@hilbar.llc`. Read the reports, then change `p=none` to `p=quarantine`.
