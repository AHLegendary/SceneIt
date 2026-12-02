import { Fragment } from 'react'
import { splitMentions, useMentions } from '../lib/mentions.js'
import { userHref } from '../lib/route.js'
import { getState as getAccount } from '../lib/supabaseStore.js'

// Post text with its @mentions drawn as links to the tagged people. The text
// is never parsed as HTML: plain runs and the link labels are React text, and
// each link goes to the profile of the user id stored with the mention (by
// its current username), not to whatever the text says. An @word that isn't a
// mention stays plain text.
//
//   kind     'review' or 'comment'
//   id       the review or comment id
//   text     its text
//   plain    draw no links (e.g. while a spoiler is blurred)
export default function MentionText({ kind, id, text, plain = false }) {
  const mentions = useMentions(kind, plain ? null : id, text)
  if (plain || !mentions.length) return text
  const me = getAccount()?.user?.id ?? null
  return splitMentions(text, mentions).map((part, i) =>
    part.mention ? (
      <a
        key={i}
        className="mention"
        href={part.mention.userId === me ? '#/profile' : userHref(part.mention.username)}
        title={`@${part.mention.username}`}
      >
        {part.text}
      </a>
    ) : (
      <Fragment key={i}>{part.text}</Fragment>
    ),
  )
}
