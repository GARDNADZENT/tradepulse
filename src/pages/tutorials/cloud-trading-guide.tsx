import React from 'react';
import './cloud-trading-guide.scss';

const CloudTradingGuide: React.FC = () => (
    <article className='cloud-trading-guide' data-testid='cloud-trading-guide'>
        <header className='cloud-trading-guide__hero'>
            <span className='cloud-trading-guide__eyebrow'>Cloud execution · mobile alerts</span>
            <h1>How Cloud Trading works</h1>
            <p>
                Unlike a normal Bot Builder strategy that runs in your browser, a cloud bot runs on the provider’s
                server and can continue trading while your phone or browser is offline. That convenience requires
                trusting the provider with a Deriv API token that has trade permission.
            </p>
            <div className='cloud-trading-guide__notice' role='note'>
                <strong>Understand the credential boundary.</strong> Deriv OAuth signs you in to the main app, but
                continuous server-side trading needs a separate Deriv API token. Only enter your Deriv password on
                Deriv’s own authentication page. A trade-enabled token stored by a third-party cloud service can
                place trades on your account; never share it or the Telegram linking URL. This guide describes the
                Binarytool workflow; it does not connect accounts or run cloud bots through this site, and the listed
                endpoints belong to that third-party service.
            </div>
        </header>

        <section className='cloud-trading-guide__section' aria-labelledby='cloud-flow-title'>
            <div className='cloud-trading-guide__section-heading'>
                <span className='cloud-trading-guide__section-kicker'>THE CONNECTION PATH</span>
                <h2 id='cloud-flow-title'>From sign-in to a server-run bot</h2>
            </div>
            <ol className='cloud-trading-guide__flow'>
                <li><span>1</span><strong>Your browser</strong><small>Starts Deriv OAuth with PKCE</small></li>
                <li><span>2</span><strong>Deriv sign-in</strong><small>You authenticate at auth.deriv.com</small></li>
                <li><span>3</span><strong>Cloud session</strong><small>Links to the account active in the main app</small></li>
                <li><span>4</span><strong>Private runner</strong><small>Runs the selected bot on the provider’s server</small></li>
                <li><span>5</span><strong>Deriv API</strong><small>Receives authorized buy/sell requests</small></li>
            </ol>
            <p className='cloud-trading-guide__fine-print'>
                The described flow exchanges the one-time OAuth code through <code>/api/oauth-token</code>, then links
                the cloud session through <code>/api/cloud/auth/deriv/session</code>. OAuth is not the same as the
                persistent API token used by a server runner.
            </p>
        </section>

        <section className='cloud-trading-guide__section' aria-labelledby='cloud-steps-title'>
            <div className='cloud-trading-guide__section-heading'>
                <span className='cloud-trading-guide__section-kicker'>SETUP &amp; OPERATION</span>
                <h2 id='cloud-steps-title'>What happens step by step</h2>
            </div>
            <div className='cloud-trading-guide__steps'>
                <section className='cloud-trading-guide__card'>
                    <span className='cloud-trading-guide__number'>01</span>
                    <h3>Sign in and link the session</h3>
                    <p>
                        The main app sends you to Deriv OAuth with trade scope and PKCE. After the one-time code is
                        exchanged, Cloud Trader checks the active session and links to the Deriv account currently
                        connected in the main app. The described cloud-session link check polls about once per second.
                    </p>
                    <code>/api/oauth-token · /api/cloud/auth/deriv/session</code>
                </section>
                <section className='cloud-trading-guide__card'>
                    <span className='cloud-trading-guide__number'>02</span>
                    <h3>Connect a server API token</h3>
                    <p>
                        Browser OAuth does not keep a cloud runner authorized after you go offline. Cloud Trader asks
                        for a Deriv API token with trade permission and stores it on its server. The described service
                        can periodically re-check or disconnect the credential; you can also revoke it in Deriv’s
                        Connected apps or API Token Manager. Revocation blocks new server-authorized trades but does
                        not close contracts already open.
                    </p>
                    <code>/cloud-trading/credentials · credentials/:id/check · credentials/:id/logout</code>
                </section>
                <section className='cloud-trading-guide__card'>
                    <span className='cloud-trading-guide__number'>03</span>
                    <h3>Build or choose a strategy</h3>
                    <p>
                        You can describe a strategy in the chat panel, choose a library bot, or use a quick bot. For
                        AI-built bots, the interface describes a pipeline: Queued → Writing the code → Testing on real
                        ticks → Fixing issues → Packaging → Deploying → Going live → Waiting for the first heartbeat.
                    </p>
                    <code>/cloud-trading/strategy/chat · /cloud-trading/bots/:id/build</code>
                </section>
                <section className='cloud-trading-guide__card'>
                    <span className='cloud-trading-guide__number'>04</span>
                    <h3>Set risk limits before running</h3>
                    <p>
                        Configure the stake and max stake, daily loss limit and profit target, maximum trades per day,
                        maximum consecutive losses, and any optional martingale or recovery rules. Select Demo or Real
                        mode deliberately and review every default before starting.
                    </p>
                    <code>/cloud-trading/bots/:id/mode · /cloud-trading/bots/:id/credential</code>
                </section>
                <section className='cloud-trading-guide__card cloud-trading-guide__card--wide'>
                    <span className='cloud-trading-guide__number'>05</span>
                    <h3>Run, monitor, and stop safely</h3>
                    <p>
                        Starting toggles the private server runner. The web UI can show equity, logs, trade history,
                        and heartbeats. Stopping the bot or revoking its token prevents new orders, but a contract
                        already bought remains open on Deriv until it expires or is sold.
                    </p>
                    <code>/cloud-trading/bots/:id/run</code>
                </section>
            </div>
        </section>

        <section className='cloud-trading-guide__section' aria-labelledby='telegram-title'>
            <div className='cloud-trading-guide__section-heading'>
                <span className='cloud-trading-guide__section-kicker'>TWO DIFFERENT TELEGRAM FEATURES</span>
                <h2 id='telegram-title'>How Telegram is connected</h2>
                <p>Telegram carries notifications and controls; it is not the trading engine and does not hold funds.</p>
            </div>
            <div className='cloud-trading-guide__telegram-grid'>
                <section className='cloud-trading-guide__card cloud-trading-guide__card--accent'>
                    <span className='cloud-trading-guide__tag'>CLOUD TRADER</span>
                    <h3>Server notifications and bot controls</h3>
                    <ol>
                        <li>Choose <strong>Telegram notifications → Connect Telegram</strong> in Cloud Trader.</li>
                        <li>Open the one-time deep link and press Start in Binarytool’s private notification bot.</li>
                        <li>The app checks status about every 2.5 seconds for up to 15 minutes; wait until it reports linked.</li>
                    </ol>
                    <p>
                        The app creates a Telegram destination and receives a one-time deep link to Binarytool’s
                        notification bot. The server can send bought/won/lost trade alerts and bot-ready or bot-stopped
                        notices. Inline Pause/Resume buttons can control the specific bot; a private chat is important
                        because anyone with access to it may be able to use those controls.
                    </p>
                    <p>
                        Statuses can be linked, unlinked, blocked (for example, if the bot is blocked), or off.
                        Telegram <code>/stop</code> pauses alerts, and you can disable alerts for one bot in its
                        Settings tab. <strong>Send test alert</strong> tests delivery; deleting the destination
                        disconnects Telegram. None of these alert controls is a substitute for stopping trading.
                    </p>
                    <code>POST /cloud-trading/destinations · /destinations/:id/test</code>
                </section>
                <section className='cloud-trading-guide__card'>
                    <span className='cloud-trading-guide__tag'>BOT BUILDER</span>
                    <h3>Browser bot’s “Notify Telegram” block</h3>
                    <p>
                        This separate feature uses your own Telegram bot created with BotFather, plus its bot token and
                        your chat ID. The browser bot sends the message directly to Telegram’s API. It has no cloud
                        relay and no per-bot Pause/Resume buttons; it only works while the browser bot is running.
                    </p>
                    <p>
                        Do not paste a bot token into a public workspace, screenshot, or shared bot. Treat it like a
                        password and revoke it with BotFather if it is exposed.
                    </p>
                </section>
            </div>
        </section>

        <section className='cloud-trading-guide__section cloud-trading-guide__section--warning' aria-labelledby='cloud-gotchas-title'>
            <div className='cloud-trading-guide__section-heading'>
                <span className='cloud-trading-guide__section-kicker'>IMPORTANT LIMITS</span>
                <h2 id='cloud-gotchas-title'>Know what alerts and stop buttons do</h2>
            </div>
            <div className='cloud-trading-guide__gotchas'>
                <div>
                    <h3>Disconnecting Telegram does not stop trading</h3>
                    <p>
                        It disconnects alerts and their Pause/Resume controls. The cloud bot may continue running.
                        Likewise, Telegram <code>/stop</code> silences alerts; it is not an emergency trading stop.
                    </p>
                </div>
                <div>
                    <h3>Use a trading stop for an emergency</h3>
                    <p>
                        Stop the bot inside Cloud Trader or use the provider’s session pause-bots control
                        (<code>/cloud-trading/session/pause-bots</code>). Revoking the Deriv API token is another way
                        to prevent new trades, but does not close contracts already open.
                    </p>
                </div>
            </div>
        </section>

        <section className='cloud-trading-guide__section' aria-labelledby='cloud-cost-title'>
            <div className='cloud-trading-guide__section-heading'>
                <span className='cloud-trading-guide__section-kicker'>CREDITS &amp; PRICING</span>
                <h2 id='cloud-cost-title'>Check costs before building</h2>
            </div>
            <div className='cloud-trading-guide__pricing'>
                <p>According to the pricing details provided for this guide, bot builds use credits; basic templates are free.</p>
                <ul>
                    <li><strong>Starter:</strong> 100 credits · about KES 130</li>
                    <li><strong>Intermediate:</strong> 500 credits · about KES 650</li>
                    <li><strong>Pro:</strong> 1,000 credits · about KES 1,300</li>
                </ul>
                <p>
                    These estimates assume the stated default rate of KES 130 per USD. Some library bots are described
                    as running on the server without AI charges. Pricing, credit usage, and available bots can change;
                    confirm the current price in Cloud Trader before purchasing.
                </p>
            </div>
        </section>

        <footer className='cloud-trading-guide__footer'>
            <strong>Third-party service and trading risk:</strong> Cloud execution can be convenient, but it depends on
            the provider’s server, token security, connectivity, and the strategy’s behavior. Trades can lose money;
            limits and alert delivery are not guarantees. Test in Demo first, use only risk limits you understand, and
            verify permissions and current service terms directly with Deriv and the cloud provider.
        </footer>
    </article>
);

export default CloudTradingGuide;
