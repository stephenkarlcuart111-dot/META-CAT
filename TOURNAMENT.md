# Weekly CORE Tournament: setup and launch

The website still says "Coming soon". Do all steps and the live test before removing that label.

1. Database: run `supabase/tournament.sql` in the Supabase SQL editor (adds one table and one view).
2. Signer key: open `/tournament-admin.html`, press "Create price-signer key".
3. Deploy: on the same page enter the signer address and the team wallet, connect the owner wallet, deploy.
   Keep the owner wallet safe (it chooses winners). The team wallet cannot be changed.
4. Vercel environment variables, then redeploy:
   - TOURNAMENT_ADDRESS   (from step 3)
   - QUOTE_SIGNER_KEY     (from step 2; secret)
   - SUPABASE_URL         https://bzhfavfagkgncwhreaxr.supabase.co
   - SUPABASE_SERVICE_KEY (Supabase > Settings > API keys, secret key; never put it in a file)
5. Live test at `/tournament.html` with real CORE: connect, pay, play Endless, see the score on the board,
   then after Monday 00:00 UTC (+1 hour) pay out from the admin page and claim.
6. Only then remove "Coming soon" from index.html and link the tournament page.

## What is and is not guaranteed
- The contract holds the money. It checks the signed quote, the exact amount and one use per quote.
- 80% to up to 10 winners, 20% to the team wallet. The owner cannot withdraw the pool any other way,
  but the owner does choose the winners. Every payout is public on chain.
- If a week is not finalized within 14 days, players can refund themselves.
- Scores come from the player's browser. The server rejects impossible ones; a skilled cheater can
  still fake a plausible score. Review the top 10 (run time, points per second) before paying.
- The contract has not had an independent audit.

## Tests
    npm install && npm test
