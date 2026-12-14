// Contact form. Stored for the team to answer from the admin dashboard; the sender gets a confirmation (without
// their message) and the team address set in Admin → Operations gets a short notice.
import { type FormSpec, insertOnce, notifyTeam, queueEmail } from "../_shared/form.ts";
import { email, oneOf, text } from "../_shared/validate.ts";

import { CONTACT_TOPICS as TOPICS } from "../_shared/options.ts";

const validate = (b: Record<string, unknown>) => ({
  name: text(b, "name", "your name", 120)!,
  email: email(b),
  topic: oneOf(b, "topic", TOPICS, "Choose a topic."),
  message: text(b, "message", "your message", 3000)!,
});

export const spec: FormSpec<ReturnType<typeof validate>> = {
  name: "contact",
  rate: { max: 5, windowSeconds: 3600 },
  validate,
  async save(d, db) {
    const id = await insertOnce(db, "contact_messages", d);
    if (!id) return { already: true };
    await queueEmail(db, `contact:${id}`, d.email, "contact_message_received", { name: d.name, topic: d.topic });
    await notifyTeam(db, `team_contact:${id}`, { kind: "contact_message", name: d.name, topic: d.topic });
    return {};
  },
};
