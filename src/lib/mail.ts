import nodemailer from 'nodemailer'

/** With a `cid`, the file also shows inside the email where its HTML says `src="cid:<cid>"`. */
export type MailAttachment = { filename: string; content: Buffer; contentType: string; cid?: string }

export async function sendMail({ to, subject, html, attachments }: { to: string; subject: string; html: string; attachments?: MailAttachment[] }) {
  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: parseInt(process.env.SMTP_PORT ?? '587'),
    secure: process.env.SMTP_PORT === '465',
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
  })

  await transporter.sendMail({
    from: `Vochus Easy Save <${process.env.SMTP_FROM}>`,
    to,
    subject,
    html,
    ...(attachments?.length ? { attachments } : {}),
  })
}
