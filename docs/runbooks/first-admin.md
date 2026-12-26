# Runbook: make the first admin

For Abdullah, once, right after the first release to production. You need no programming knowledge, only the Supabase dashboard and the app. It takes about ten minutes.

Mahol is invite-only, and only an admin can invite people. So the very first person is invited by hand, joins like everyone else, and is then made an admin by hand. After that the admin console does everything, and these steps refuse to work a second time.

**Before you start**

- The release has finished, and the steps for sign-in in `infra/MANUAL.md` are done (including the "Before User Created" hook).
- Decide which e-mail address will be the admin. Use one that only you can open. Below it is called **YOUR ADDRESS**.

## 1. Open the SQL editor of the right project

1. Go to `supabase.com/dashboard` and sign in.
2. Open the **production** project. Check the name at the top of the page. Don't do this in the staging project.
3. In the menu on the side, open **SQL Editor**, then make a new, empty query.

You see an empty text field and a button **Run**. Supabase may keep what you type there as a "snippet" that others in the project can see. Delete the snippet at the end (step 5).

## 2. Invite yourself

Paste this line, put your address between the quotes, and press **Run**:

```sql
select private.add_email_invite('YOUR ADDRESS');
```

| You see | It means |
|---|---|
| `added` | Good. Go on with step 3 |
| `already_invited` | Also good: it was done before. Go on with step 3 |
| `invalid` | There is a typing mistake in the address, or a letter that only looks like an English one (this happens with copied text). Type it by hand and run it again |
| `not_accepted` | Throw-away e-mail services can't be used. Take another address |
| an error with `does not exist` | The release hasn't reached this database, or this is another project. Check the project name. If it is right, stop and ask the team |

**Typed a wrong address, and it answered `added`?** Take that invite away, or its owner could join. Put the wrong address between the quotes:

```sql
delete from private.signup_email_invites
 where email_key = private.email_normalised(private.clean_email('WRONG ADDRESS'))
returning 'removed' as result;
```

Supabase may first warn that the query deletes data and ask you to confirm. That is expected for this line: it removes only the invite for the address you typed. Confirm it, once you have checked that the line is exactly the one above.

You should see `removed`. No row means that this address has no invite: compare it with what you typed before. Then invite the right one. (Once you are the admin, the page **Invites** does this.)

## 3. Join in the app

1. Open the production website in your normal browser and choose to sign in.
2. Use Google with the same address, or ask for a code by e-mail and type it in.
3. Fill in the whole sign-up form (name, gender, 18+, city, interests, terms) until you see the Discover page.

If the app says that Mahol is invite-only, the address differs from the one in step 2. Sign in with the invited one, or go back to step 2 with the other one.

## 4. Become the admin

Back in the SQL editor, empty the field, paste this line with the same address, and press **Run**:

```sql
select private.make_first_admin('YOUR ADDRESS');
```

You should see: `done: this account is now an admin`

If it refuses, nothing was changed. Look for one of these words in the red text:

| You see | What to do |
|---|---|
| `user_not_found` | No account has this address yet. Finish step 3 with exactly this address. If you used Google, take the address of that Google account |
| `invalid_email` | The address holds a letter that only looks like an English one. Type it by hand |
| `profile_incomplete` | The sign-up form isn't finished. Open the app, finish it, and run the line again |
| `account_inactive` | This account is suspended, banned or deleted. Use another address, from step 2 |
| `admin_exists` | There is an admin already. If that is you, you are done. If it isn't, stop and tell the team: somebody else may have made themselves admin |
| anything else | Copy the red text and ask the team. Don't try other commands |

## 5. Check, and tidy up

1. In the app, open the website address followed by `/admin`. You see **Admin** and, below it, **Signed in as Admin**. If you get "not found", reload the page once.
2. Open **Audit log**. There is an entry `user.first_admin`.
3. In the SQL editor, delete the query, so that your address doesn't stay there.

## 6. Before you publish a plan yourself

At the start, a plan can only go live when its host's ID was checked. That counts for you too, and nobody can check their own ID. Until then you can save drafts. Choose one:

- **Someone else checks yours.** Invite a person you trust, make them a moderator (**Users**, **Change role**), send in your ID in the app, and let them approve it under **Verifications**.
- **Switch the rule off.** **Settings**, **Hosts need a checked ID**, off. Then everybody can publish without a checked ID, so switch it on again as soon as you can. Plans that are live stay live.

## From now on

- Invite people: admin console, **Invites**. Paste one or more addresses. Mahol doesn't write to them, so tell them yourself that they can join.
- Make someone a moderator or ambassador: **Users**, find them, **Change role**.
- A second admin is on purpose not possible in the console. If you need one, ask the team.
- "Hosts need a checked ID" and the limits on new accounts are under **Settings**.
- If you can't open the admin account any more, ask the team. Don't run step 4 again: it will answer `admin_exists`.
