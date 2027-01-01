"use client";

import {
  SignInButton,
  SignUpButton,
  UserButton,
  useAuth,
} from "@clerk/nextjs";
import {
  FormEvent,
  ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { mountSuggestions, nativeChips, pairedText, protocol } from "./lib/native-search";
import { historyItem, webMode } from "./lib/conversation-context";
import { conversationBeforeMessage } from "./lib/conversation-edit";
import { starterActions, textStarters, textOnlyNotice, type StarterAction } from "./lib/starter-actions";
import {
  parseSafeMarkdown,
  type InlineToken,
} from "./lib/safe-markdown";

const authUiEnabled = Boolean(
  process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY,
);

type ReferenceItem = {
  title?: string;
  url?: string;
  label?: string;
  source?: string;
};

type ChatMessage = {
  id: number;
  role: "user" | "assistant";
  text: string;
  references?: ReferenceItem[];
  disclosure?: string;
  mode?: string;
  widget?: string;
  label?: string;
};

function InlineMarkdown({ tokens }: { tokens: InlineToken[] }) {
  return tokens.map((token, index) => {
    const key = `${token.type}-${index}`;
    if (token.type === "strong") return <strong key={key}>{token.value}</strong>;
    if (token.type === "emphasis") return <em key={key}>{token.value}</em>;
    if (token.type === "code") return <code key={key}>{token.value}</code>;
    if (token.type === "link") {
      return (
        <a key={key} href={token.href} target="_blank" rel="noreferrer">
          {token.value}
        </a>
      );
    }
    return <span key={key}>{token.value}</span>;
  });
}

function SearchPair({message}: {message: ChatMessage}) {
  const host = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useLayoutEffect(() => {
    const node = host.current;
    if (!node) return;
    try {
      setVisible(mountSuggestions(node, message.widget));
    } catch {
      setVisible(false);
    }
    return () => { node.shadowRoot?.replaceChildren(); };
  }, [message.widget]);
  return <div dir="auto">
    {visible ? <>
      <div>{message.label}</div>
      <div className="messageText">{message.text}</div>
    </> : <div>Web search is temporarily unavailable.</div>}
    <div ref={host} hidden={!visible} dir="ltr" />
  </div>;
}

function AssistantMessage({ text }: { text: string }) {
  return (
    <div className="messageText assistantMarkdown">
      {parseSafeMarkdown(text).map((block, index) => {
        const content = <InlineMarkdown tokens={block.tokens} />;
        if (block.type === "heading") {
          return (
            <div className={`markdownHeading level${block.level}`} key={index}>
              {content}
            </div>
          );
        }
        if (block.type === "bullet" || block.type === "numbered") {
          return (
            <div className={`markdownListItem ${block.type}`} key={index}>
              <span className="markdownMarker" aria-hidden="true">
                {block.type === "bullet" ? "•" : `${block.marker}.`}
              </span>
              <span>{content}</span>
            </div>
          );
        }
        return block.tokens.length === 1 && block.tokens[0].value === "" ? (
          <div className="markdownSpacer" key={index} aria-hidden="true" />
        ) : (
          <div className="markdownParagraph" key={index}>
            {content}
          </div>
        );
      })}
    </div>
  );
}

function Logo() {
  return (
    <div className="logo">
      <div className="logoMark" aria-hidden="true">
        <svg viewBox="0 0 36 36">
          <rect
            x="7"
            y="4"
            width="22"
            height="28"
            rx="5"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          />
          <path
            d="M18 9v18M13 13l5-5 5 5M13 23l5 5 5-5"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </div>

      <span>
        elevator<span className="logoDot">.help</span>
      </span>
    </div>
  );
}

function PlusIcon() {
  return (
    <svg viewBox="0 0 24 24">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

function ArrowIcon() {
  return (
    <svg viewBox="0 0 24 24">
      <path d="M12 19V5M6.5 10.5 12 5l5.5 5.5" />
    </svg>
  );
}

function PhotoIcon() {
  return (
    <svg viewBox="0 0 24 24">
      <rect x="3" y="5" width="18" height="14" rx="3" />
      <circle cx="9" cy="10" r="2" />
      <path d="m4.5 17 4.5-4 3.2 2.6 2.7-2.4 4.6 3.8" />
    </svg>
  );
}

function FileIcon() {
  return (
    <svg viewBox="0 0 24 24">
      <path d="M7 3h7l4 4v14H7z" />
      <path d="M14 3v5h5M10 13h5M10 17h5" />
    </svg>
  );
}

function SendBox({
  value,
  onChange,
  onSubmit,
  loading,
  disabled = false,
  compact = false,
}: {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  loading: boolean;
  disabled?: boolean;
  compact?: boolean;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [replacement, setReplacement] = useState<StarterAction | null>(null);
  const [guided, setGuided] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const first = useRef<HTMLButtonElement>(null);
  const locked = loading || disabled;

  useLayoutEffect(() => {
    if (locked) {
      setMenuOpen(false);
      setReplacement(null);
      setGuided(false);
    } else if (replacement) cancel.current?.focus();
    else if (menuOpen) first.current?.focus();
  }, [locked, replacement, menuOpen]);

  function close() {
    setMenuOpen(false);
    setReplacement(null);
    if (menuOpen) toggle.current?.focus();
    else input.current?.focus();
  }

  function applyStarter(item: StarterAction) {
    if (locked) return;
    setReplacement(null);
    setMenuOpen(false);
    setGuided(textStarters.some(choice => choice.id === item.id));
    onChange(item.initialQuestion);
    input.current?.focus();
  }

  function choose(item: StarterAction) {
    if (locked || replacement) return;
    setMenuOpen(false);
    if (value.length) setReplacement(item);
    else applyStarter(item);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (locked || replacement || menuOpen || !value.trim()) return;
    setGuided(false);
    onSubmit();
  }

  return (
    <div className={`composerWrap ${compact ? "compact" : ""}`}
      onKeyDown={event => {
        if (event.key === "Escape" && (menuOpen || replacement)) {
          event.preventDefault();
          close();
        }
      }}>
      {replacement && (
        <div className="starterPanel" role="group" aria-label="Replace draft">
          <p id="replacementNote">Replace your draft with “{replacement.initialQuestion}”?</p>
          <button type="button" ref={cancel} aria-describedby="replacementNote"
            disabled={locked} onClick={close}>Cancel</button>
          <button type="button" disabled={locked}
            onClick={() => applyStarter(replacement)}>Replace draft</button>
        </div>
      )}
      <form className="composer" onSubmit={submit}>
        <div className="plusArea">
          <button
            type="button"
            ref={toggle}
            className="roundButton plusButton"
            aria-label="Text help for a photo or document"
            aria-expanded={menuOpen}
            aria-controls="textStarters"
            disabled={locked || !!replacement}
            onClick={() => { if (!locked && !replacement) setMenuOpen(!menuOpen); }}
          >
            <PlusIcon />
          </button>
          <div id="textStarters" className="starterMenu" hidden={!menuOpen}>
            <p id="textNotice">{textOnlyNotice}</p>
            {textStarters.map((item, index) => (
              <button type="button" key={item.id} ref={index === 0 ? first : undefined}
                aria-describedby="textNotice" disabled={locked || !menuOpen}
                onClick={() => choose(item)}>
                <span className="menuIcon" aria-hidden="true">
                  {item.id === "photo" ? <PhotoIcon /> : <FileIcon />}
                </span>
                <span><strong>{item.label}</strong><small>{item.hint}</small></span>
              </button>
            ))}
            <button type="button" disabled={locked || !menuOpen} onClick={close}>Cancel</button>
          </div>
        </div>

        <textarea
          ref={input}
          aria-label="Question"
          aria-describedby={guided ? "guidedNotice" : undefined}
          readOnly={!!replacement}
          onFocus={() => setMenuOpen(false)}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={
            disabled
              ? "Sign in to ask a technical question…"
              : "Ask about a fault, controller, component, standard or project…"
          }
          rows={1}
          disabled={loading || disabled}
        />

        <button
          className="roundButton sendButton"
          type="submit"
          aria-label="Send question"
          disabled={!value.trim() || locked || !!replacement || menuOpen}
        >
          {loading ? (
            <span className="spinner" />
          ) : (
            <ArrowIcon />
          )}
        </button>
      </form>

      {guided && <p id="guidedNotice" className="guidedNotice">{textOnlyNotice}</p>}
      {!compact && (
        <div className="quickPrompts" role="group" aria-label="Example questions">
          {starterActions.map(item => (
            <button key={item.id} type="button" disabled={locked || !!replacement}
              onClick={() => choose(item)}>{item.label}</button>
          ))}
        </div>
      )}
    </div>
  );
}

function AuthControls({ prominent = false }: { prominent?: boolean }) {
  const { isLoaded, isSignedIn } = useAuth();

  if (!isLoaded) {
    return <div className="authControls" aria-hidden="true" />;
  }

  return (
    <div className={`authControls ${prominent ? "prominent" : ""}`}>
      {!isSignedIn ? (
        <>
          <SignInButton mode="modal">
            <button type="button" className="authSecondary">Sign in</button>
          </SignInButton>
          <SignUpButton mode="modal">
            <button type="button" className="authPrimary">Create account</button>
          </SignUpButton>
        </>
      ) : (
        <UserButton />
      )}
    </div>
  );
}

function SourceList({
  references,
}: {
  references?: ReferenceItem[];
}) {
  if (!references?.length) return null;

  return (
    <div className="sources">
      <div className="sourcesTitle">
        Sources &amp; References
      </div>

      <div className="sourceList">
        {references.map((reference, index) => {
          const name =
            reference.title ||
            reference.label ||
            reference.source ||
            `Source ${index + 1}`;

          if (reference.url) {
            return (
              <a
                key={`${name}-${index}`}
                href={reference.url}
                target="_blank"
                rel="noreferrer"
              >
                {name}
              </a>
            );
          }

          return (
            <span key={`${name}-${index}`}>
              {name}
            </span>
          );
        })}
      </div>
    </div>
  );
}

function Bubble({
  children,
  role,
  anchorId,
}: {
  children: ReactNode;
  role: "user" | "assistant";
  anchorId?: string;
}) {
  return (
    <div
      id={anchorId}
      className={`messageRow ${role}`}
    >
      <div className="messageInner">
        {role === "assistant" && (
          <div className="assistantAvatar">
            <svg viewBox="0 0 36 36">
              <rect
                x="8"
                y="4"
                width="20"
                height="28"
                rx="5"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              />
              <path
                d="M18 9v18M14 13l4-4 4 4M14 23l4 4 4-4"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
        )}

        <div className="messageContent">
          {children}
        </div>
      </div>
    </div>
  );
}

function ChatExperience({
  canAsk,
  authLoading = false,
  getAuthToken,
}: {
  canAsk: boolean;
  authLoading?: boolean;
  getAuthToken?: () => Promise<string | null>;
}) {
  const [question, setQuestion] = useState("");
  const pending = useRef<AbortController | null>(null);
  // An immediate follow-up can share a timestamp with the preceding answer.
  const nextMessage = useRef(0);
  useLayoutEffect(() => () => pending.current?.abort(), []);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editingMessageId, setEditingMessageId] = useState<number | null>(null);
  const [editingText, setEditingText] = useState("");
  const [dailyQuestions, setDailyQuestions] = useState<{
    limit: number;
    remaining: number;
  } | null>(null);

  const hasConversation = messages.length > 0;

  useEffect(() => {
    const latestMessage = messages[messages.length - 1];

    if (!latestMessage || latestMessage.role !== "user") return;

    const frame = requestAnimationFrame(() => {
      document
        .getElementById(`message-${latestMessage.id}`)
        ?.scrollIntoView({
          behavior: "smooth",
          block: "start",
        });
    });

    return () => cancelAnimationFrame(frame);
  }, [messages]);

  async function ask(
    customQuestion?: string,
    baseMessages: ChatMessage[] = messages,
    userMessageId: number = ++nextMessage.current,
  ) {
    const finalQuestion = (
      customQuestion ?? question
    ).trim();

    if (!finalQuestion || loading || !canAsk) return;

    const userMessage: ChatMessage = {
      id: userMessageId,
      role: "user",
      text: finalQuestion,
    };

    setMessages([...baseMessages.map(m => webMode(m.mode)
      ? {id:m.id, role:m.role, mode:m.mode, text:""} : m), userMessage]);

    setQuestion("");
    setLoading(true);
    setError(null);

    const request = new AbortController();
    pending.current = request;
    try {
      const authToken = getAuthToken ? await getAuthToken() : null;
      if (request.signal.aborted) return;
      const response = await fetch("/api/ask", {
        signal: request.signal,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(authToken && typeof HTMLElement !== "undefined" && typeof HTMLElement.prototype.attachShadow === "function"
            ? { "X-Search-Display": protocol } : {}),
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          question: finalQuestion,
          history: baseMessages.slice(-10).map(historyItem),
        }),
      });

      const data: any = await response.json();
      if (request.signal.aborted) return;

      if (
        Number.isInteger(data?.dailyQuestions?.limit) &&
        Number.isInteger(data?.dailyQuestions?.remaining)
      ) {
        setDailyQuestions({
          limit: data.dailyQuestions.limit,
          remaining: data.dailyQuestions.remaining,
        });
      }

      if (webMode(data?.mode)) {
        if (!response.ok || !authToken || data.protocol !== protocol ||
            !nativeChips(data.widget) || !pairedText(data.answer) || typeof data.label !== "string")
          throw new Error("Web search is temporarily unavailable.");
        const pair: ChatMessage = {
          id:++nextMessage.current, role:"assistant", mode:data.mode, text:data.answer,
          widget:data.widget, label:data.label,
        };
        setMessages(current => [...current, pair]);
        return;
      }
      if (!response.ok) {
        throw new Error(
          data?.error ||
            `Request failed with status ${response.status}`
        );
      }

      const answer =
        typeof data?.answer === "string"
          ? data.answer
          : typeof data?.text === "string"
            ? data.text
            : typeof data?.response === "string"
              ? data.response
              : "I could not generate a technical answer.";

      const rawReferences =
        Array.isArray(data?.references)
          ? data.references
          : Array.isArray(data?.sources)
            ? data.sources
            : [];

      const references: ReferenceItem[] =
        rawReferences.map((item: any) => {
          if (typeof item === "string") {
            return {
              title: item,
            };
          }

          return {
            title:
              item?.title ||
              item?.name ||
              item?.label,
            label: item?.label,
            source: item?.source,
            url:
              item?.url ||
              item?.uri ||
              item?.link,
          };
        });

      const assistantMessage: ChatMessage = {
        id: ++nextMessage.current,
        role: "assistant",
        text: answer,
        references,
        disclosure:
          typeof data?.disclosure === "string"
            ? data.disclosure
            : undefined,
        mode: typeof data?.mode === "string" ? data.mode : undefined,
      };

      setMessages((current) => [
        ...current,
        assistantMessage,
      ]);
    } catch (requestError) {
      if (request.signal.aborted) return;
      const message =
        requestError instanceof Error
          ? requestError.message
          : String(requestError);

      setError(message);
    } finally {
      if (pending.current === request) pending.current = null;
      if (!request.signal.aborted) setLoading(false);
    }
  }

  function startEditing(message: ChatMessage) {
    if (loading) return;
    setEditingMessageId(message.id);
    setEditingText(message.text);
    setError(null);
  }

  function cancelEditing() {
    setEditingMessageId(null);
    setEditingText("");
  }

  function submitEditedMessage(messageId: number) {
    const revisedQuestion = editingText.trim();
    const earlierConversation = conversationBeforeMessage(messages, messageId);
    if (!earlierConversation || !revisedQuestion || loading || !canAsk) return;

    cancelEditing();
    void ask(revisedQuestion, earlierConversation, messageId);
  }


  return (
    <main className="page">
      <header className="header">
        <Logo />

        <div className={`headerRight ${authUiEnabled ? "authEnabled" : ""}`}>
          {authUiEnabled ? (
            <AuthControls />
          ) : (
            <>
              <span className="statusDot" />
              <span>Development</span>
            </>
          )}
        </div>
      </header>

      {!hasConversation ? (
        <section className="landing">
          <div className="landingInner">
            <div className="eyebrow">
              The Elevator AI Assistant
            </div>

            <h1>
              Find the answer.
              <br />
              <span>Get the lift moving.</span>
            </h1>

            <p className="subtitle">
              Technical knowledge, documentation and guided
              troubleshooting for elevator technicians,
              engineers, inspectors and architects.
            </p>

            <div className="runningLine">
              <span className="check">✓</span>
              Let&apos;s keep your elevator running.
            </div>

            <h2>
              How can I help with your elevator today?
            </h2>

            <SendBox
              value={question}
              onChange={setQuestion}
              onSubmit={() => ask()}
              loading={loading}
              disabled={!canAsk || authLoading}
            />

            {dailyQuestions && (
              <div className="dailyQuota">
                {dailyQuestions.remaining} of {dailyQuestions.limit} questions
                remaining today
              </div>
            )}

            {!canAsk && !authLoading && (
              <div className="authGate">
                <strong>Sign in to use elevator.help</strong>
                <span>Your conversations are not saved as account history.</span>
                <AuthControls prominent />
              </div>
            )}


            {error && (
              <div className="errorBox">
                {error}
              </div>
            )}

            <div className="landingFootnote">
              elevator.help can make mistakes. Verify
              safety-critical information against current
              technical documentation and applicable standards.
            </div>
          </div>
        </section>
      ) : (
        <section className="chatView">
          <div className="conversation">
            {messages.map((message) => webMode(message.mode) && !message.widget ? null : (
              <Bubble
                key={message.id}
                role={message.role}
                anchorId={
                  message.role === "user"
                    ? `message-${message.id}`
                    : undefined
                }
              >
                {message.role === "user" && editingMessageId === message.id ? (
                  <form
                    className="messageEditor"
                    onSubmit={(event) => {
                      event.preventDefault();
                      submitEditedMessage(message.id);
                    }}
                  >
                    <textarea
                      value={editingText}
                      onChange={(event) => setEditingText(event.target.value)}
                      aria-label="Edit your message"
                      autoFocus
                      rows={3}
                    />
                    <div className="messageEditorActions">
                      <button type="button" onClick={cancelEditing}>
                        Cancel
                      </button>
                      <button type="submit" disabled={!editingText.trim()}>
                        Save &amp; resend
                      </button>
                    </div>
                  </form>
                ) : (
                  <>
                    {message.role === "assistant" ? (
                      webMode(message.mode) ? <SearchPair message={message} /> : <AssistantMessage text={message.text} />
                    ) : (
                      <div className="messageText">{message.text}</div>
                    )}
                    {message.role === "user" && canAsk && !loading && (
                      <button
                        type="button"
                        className="editMessageButton"
                        onClick={() => startEditing(message)}
                        aria-label="Edit and resend this message"
                      >
                        Edit
                      </button>
                    )}
                  </>
                )}

                {message.role === "assistant" && !webMode(message.mode) && (
                  <>
                    <SourceList
                      references={message.references}
                    />

                    {message.disclosure && (
                      <div className="disclosure">
                        {message.disclosure}
                      </div>
                    )}
                  </>
                )}
              </Bubble>
            ))}

            {loading && (
              <Bubble role="assistant">
                <div className="thinking">
                  <span />
                  <span />
                  <span />
                </div>
              </Bubble>
            )}

            {error && (
              <div className="chatError">
                {error}
              </div>
            )}
          </div>

          <div className="stickyComposer">
            <SendBox
              value={question}
              onChange={setQuestion}
              onSubmit={() => ask()}
              loading={loading}
              disabled={!canAsk || authLoading}
              compact
            />

            {dailyQuestions && (
              <div className="dailyQuota">
                {dailyQuestions.remaining} of {dailyQuestions.limit} questions
                remaining today
              </div>
            )}

            <div className="composerDisclaimer">
              Technical guidance should be verified
              against current manufacturer documentation,
              applicable standards and site conditions.
            </div>
          </div>
        </section>
      )}

      <style jsx global>{`
        * {
          box-sizing: border-box;
        }

        html,
        body {
          margin: 0;
          padding: 0;
          background: #ffffff;
          color: #151b18;
        }

        body {
          font-family:
            Inter,
            ui-sans-serif,
            system-ui,
            -apple-system,
            BlinkMacSystemFont,
            "Segoe UI",
            sans-serif;
        }

        button,
        textarea {
          font: inherit;
        }

        button {
          -webkit-tap-highlight-color: transparent;
        }

        .authControls {
          display: flex;
          align-items: center;
          gap: 8px;
        }

        .authControls button {
          border-radius: 999px;
          padding: 9px 14px;
          font-size: 13px;
          font-weight: 700;
          cursor: pointer;
        }

        .authSecondary {
          border: 1px solid #dce5df;
          background: #fff;
          color: #35413b;
        }

        .authPrimary {
          border: 1px solid #168947;
          background: #168947;
          color: #fff;
        }

        .authGate {
          margin: 14px auto 0;
          padding: 16px;
          border: 1px solid #dce8e0;
          border-radius: 14px;
          background: #f6faf7;
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 10px 16px;
          flex-wrap: wrap;
          color: #57635d;
          font-size: 13px;
        }

        .authGate strong {
          color: #1e2b24;
        }

        .dailyQuota {
          margin-top: 8px;
          color: #6d7872;
          font-size: 12px;
          text-align: center;
        }

        .authGate .authControls.prominent {
          margin-left: 4px;
        }

        .quickPrompts button:disabled {
          opacity: 0.5;
          cursor: not-allowed;
        }

        .editMessageButton {
          margin-top: 8px;
          padding: 4px 8px;
          border: 0;
          border-radius: 7px;
          background: transparent;
          color: #66716b;
          font-size: 11px;
          cursor: pointer;
        }

        .editMessageButton:hover {
          background: rgba(255, 255, 255, 0.55);
          color: #1c4f33;
        }

        .messageEditor textarea {
          width: min(620px, 100%);
          resize: vertical;
          border: 1px solid #cbd8d0;
          border-radius: 12px;
          padding: 12px;
          background: #fff;
          color: #151b18;
          line-height: 1.5;
          outline: none;
        }

        .messageEditor textarea:focus {
          border-color: #279158;
          box-shadow: 0 0 0 3px rgba(39, 145, 88, 0.12);
        }

        .messageEditorActions {
          margin-top: 8px;
          display: flex;
          justify-content: flex-end;
          gap: 8px;
        }

        .messageEditorActions button {
          border: 1px solid #cbd8d0;
          border-radius: 9px;
          padding: 7px 10px;
          background: #fff;
          color: #35413b;
          cursor: pointer;
        }

        .messageEditorActions button[type="submit"] {
          border-color: #168947;
          background: #168947;
          color: #fff;
        }

        .messageEditorActions button:disabled {
          opacity: 0.5;
          cursor: not-allowed;
        }

        .page {
          min-height: 100vh;
          background:
            radial-gradient(
              circle at 50% 8%,
              rgba(22, 163, 74, 0.045),
              transparent 28rem
            ),
            #ffffff;
        }

        .header {
          height: 72px;
          width: 100%;
          padding: 0 30px;
          display: flex;
          align-items: center;
          justify-content: space-between;
        }

        .logo {
          display: inline-flex;
          align-items: center;
          gap: 10px;
          font-size: 20px;
          font-weight: 720;
          letter-spacing: -0.5px;
        }

        .logoMark {
          width: 34px;
          height: 34px;
          display: grid;
          place-items: center;
          color: #159447;
        }

        .logoMark svg {
          width: 31px;
          height: 31px;
        }

        .logoDot {
          color: #159447;
        }

        .headerRight {
          display: flex;
          align-items: center;
          gap: 8px;
          color: #7b827f;
          font-size: 12px;
          font-weight: 560;
        }

        .statusDot {
          width: 7px;
          height: 7px;
          border-radius: 50%;
          background: #26aa5a;
          box-shadow: 0 0 0 4px rgba(38, 170, 90, 0.09);
        }

        .landing {
          min-height: calc(100vh - 72px);
          display: flex;
          justify-content: center;
          padding: 7vh 22px 50px;
        }

        .landingInner {
          width: min(880px, 100%);
          text-align: center;
        }

        .eyebrow {
          display: inline-flex;
          align-items: center;
          min-height: 31px;
          padding: 6px 13px;
          border-radius: 999px;
          border: 1px solid #dce7df;
          background: rgba(255, 255, 255, 0.85);
          color: #177940;
          font-size: 13px;
          font-weight: 650;
          margin-bottom: 20px;
        }

        h1 {
          margin: 0;
          font-size: clamp(42px, 6vw, 72px);
          line-height: 0.98;
          letter-spacing: -3.7px;
          font-weight: 760;
        }

        h1 span {
          color: #188c47;
        }

        .subtitle {
          width: min(680px, 100%);
          margin: 24px auto 0;
          color: #656d69;
          font-size: 17px;
          line-height: 1.62;
        }

        .runningLine {
          margin-top: 26px;
          display: inline-flex;
          align-items: center;
          gap: 8px;
          color: #5d6662;
          font-size: 14px;
          font-weight: 550;
        }

        .check {
          width: 20px;
          height: 20px;
          border-radius: 6px;
          display: grid;
          place-items: center;
          background: #e6f7ec;
          color: #169449;
          font-size: 13px;
          font-weight: 800;
        }

        h2 {
          margin: 56px 0 22px;
          color: #232925;
          font-size: clamp(23px, 3vw, 31px);
          letter-spacing: -1px;
          font-weight: 520;
        }

        .composerWrap {
          width: 100%;
          position: relative;
        }

        .composer {
          position: relative;
          min-height: 72px;
          display: flex;
          align-items: flex-end;
          gap: 9px;
          padding: 10px 10px 10px 11px;
          background: #ffffff;
          border: 1px solid #dfe5e1;
          border-radius: 28px;
          box-shadow:
            0 10px 35px rgba(25, 40, 31, 0.06),
            0 2px 7px rgba(25, 40, 31, 0.035);
          transition:
            border-color 0.18s ease,
            box-shadow 0.18s ease;
        }

        .composer:focus-within {
          border-color: #bccbc1;
          box-shadow:
            0 14px 42px rgba(25, 40, 31, 0.075),
            0 2px 8px rgba(25, 40, 31, 0.04);
        }

        .composer textarea {
          min-width: 0;
          flex: 1;
          resize: none;
          border: 0;
          outline: 0;
          background: transparent;
          min-height: 48px;
          max-height: 150px;
          padding: 14px 4px 9px;
          color: #1d231f;
          font-size: 16px;
          line-height: 1.45;
          overflow-y: auto;
        }

        .composer textarea::placeholder {
          color: #919a95;
        }

        .roundButton {
          width: 44px;
          height: 44px;
          flex: 0 0 44px;
          border-radius: 50%;
          border: 0;
          display: grid;
          place-items: center;
          cursor: pointer;
          transition:
            transform 0.16s ease,
            background 0.16s ease,
            opacity 0.16s ease;
        }

        .roundButton:hover:not(:disabled) {
          transform: scale(1.035);
        }

        .roundButton svg {
          width: 22px;
          height: 22px;
          fill: none;
          stroke: currentColor;
          stroke-width: 1.8;
          stroke-linecap: round;
          stroke-linejoin: round;
        }

        .plusButton {
          background: #f2f5f3;
          color: #4c5550;
        }

        .plusButton:hover {
          background: #e9eeeb;
        }

        .sendButton {
          background: #1b211d;
          color: white;
        }

        .sendButton:disabled {
          opacity: 0.28;
          cursor: default;
        }

        .plusArea {
          position: relative;
        }

        .starterMenu {
          position: absolute;
          z-index: 20;
          bottom: 54px;
          left: 0;
          width: min(310px, calc(100vw - 80px));
          max-height: 45dvh;
          overflow-y: auto;
          padding: 7px;
          border-radius: 17px;
          background: rgba(255, 255, 255, 0.98);
          border: 1px solid #e2e8e4;
          box-shadow: 0 15px 45px rgba(24, 38, 29, 0.13);
          text-align: left;
        }

        .starterMenu button {
          width: 100%;
          display: flex;
          align-items: center;
          gap: 12px;
          padding: 11px;
          border: 0;
          border-radius: 12px;
          background: transparent;
          color: #29302c;
          cursor: pointer;
          text-align: left;
        }

        .starterMenu button:hover {
          background: #f5f7f5;
        }

        .starterMenu strong {
          display: block;
          font-size: 13px;
          margin-bottom: 2px;
        }

        .starterMenu small {
          display: block;
          color: #52635a;
          font-size: 11px;
          line-height: 1.35;
        }

        .menuIcon {
          width: 34px;
          height: 34px;
          flex: 0 0 34px;
          border-radius: 10px;
          display: grid;
          place-items: center;
          background: #edf7f0;
          color: #168b45;
        }

        .menuIcon svg {
          width: 18px;
          height: 18px;
          fill: none;
          stroke: currentColor;
          stroke-width: 1.7;
          stroke-linecap: round;
          stroke-linejoin: round;
        }

        .starterPanel, .guidedNotice, .starterMenu p {
          font-size: 14px;
          line-height: 1.45;
          color: #36493e;
          overflow-wrap: anywhere;
          margin: 8px;
        }
        .starterPanel {
          background: white;
          border: 1px solid #dfe5e1;
          border-radius: 16px;
          padding: 10px;
          max-height: 40dvh;
          overflow: auto;
        }
        .starterPanel button {
          min-height: 44px;
          padding: 8px 12px;
          margin: 3px;
          border-radius: 12px;
          border: 1px solid #bccbc1;
          background: white;
          color: #24543a;
          cursor: pointer;
        }
        .composerWrap textarea:focus-visible,
        .composerWrap button:focus-visible {
          outline: 3px solid #147343;
          outline-offset: 2px;
        }

        .quickPrompts {
          margin: 14px auto 0;
          display: flex;
          flex-wrap: wrap;
          justify-content: center;
          gap: 8px;
        }

        .quickPrompts button {
          min-height: 38px;
          padding: 8px 13px;
          display: inline-flex;
          align-items: center;
          gap: 7px;
          border: 1px solid #e1e7e3;
          border-radius: 12px;
          background: rgba(255, 255, 255, 0.85);
          color: #525b56;
          cursor: pointer;
          font-size: 12px;
          font-weight: 570;
          transition:
            background 0.16s ease,
            border-color 0.16s ease,
            transform 0.16s ease;
        }

        .quickPrompts button:hover {
          background: #f8faf8;
          border-color: #cfd9d2;
          transform: translateY(-1px);
        }

        .landingFootnote {
          margin: 31px auto 0;
          max-width: 630px;
          color: #a0a7a3;
          font-size: 11px;
          line-height: 1.55;
        }

        .errorBox,
        .chatError {
          margin-top: 14px;
          padding: 11px 14px;
          border: 1px solid #f1c7c7;
          border-radius: 12px;
          color: #9a3434;
          background: #fff8f8;
          font-size: 13px;
        }

        .chatView {
          min-height: calc(100vh - 72px);
          display: flex;
          flex-direction: column;
        }

        .conversation {
          width: 100%;
          flex: 1;
          padding: 26px 0 185px;
        }

        .messageRow {
          width: 100%;
          padding: 20px 22px;
          scroll-margin-top: 14px;
        }

        .messageInner {
          width: min(800px, 100%);
          margin: 0 auto;
          display: flex;
          gap: 14px;
        }

        .messageRow.user .messageInner {
          justify-content: flex-end;
        }

        .messageRow.user .messageContent {
          max-width: min(650px, 88%);
          padding: 11px 15px;
          border-radius: 20px 20px 6px 20px;
          background: #f0f3f1;
        }

        .messageRow.assistant .messageContent {
          flex: 1;
          max-width: 720px;
          padding-top: 4px;
        }

        .assistantAvatar {
          width: 31px;
          height: 31px;
          flex: 0 0 31px;
          border-radius: 9px;
          display: grid;
          place-items: center;
          background: #eaf6ee;
          color: #168e47;
        }

        .assistantAvatar svg {
          width: 21px;
          height: 21px;
        }

        .messageText {
          color: #252b27;
          white-space: pre-wrap;
          font-size: 15px;
          line-height: 1.72;
        }

        .assistantMarkdown {
          white-space: normal;
        }

        .markdownParagraph,
        .markdownHeading,
        .markdownListItem {
          margin: 0 0 0.55rem;
        }

        .markdownHeading {
          font-weight: 750;
          line-height: 1.3;
        }

        .markdownHeading.level1 { font-size: 1.2em; }
        .markdownHeading.level2 { font-size: 1.1em; }
        .markdownHeading.level3 { font-size: 1em; }

        .markdownListItem {
          display: grid;
          grid-template-columns: 1.2rem 1fr;
          gap: 0.2rem;
        }

        .markdownMarker {
          color: #6f7a73;
        }

        .markdownSpacer {
          height: 0.45rem;
        }

        .assistantMarkdown code {
          padding: 0.08rem 0.28rem;
          border-radius: 0.3rem;
          background: rgba(20, 92, 55, 0.08);
          font-size: 0.92em;
        }

        .sources {
          margin-top: 22px;
          padding-top: 17px;
          border-top: 1px solid #e7ebe8;
        }

        .sourcesTitle {
          margin-bottom: 9px;
          color: #5e6862;
          font-size: 12px;
          font-weight: 700;
        }

        .sourceList {
          display: flex;
          flex-wrap: wrap;
          gap: 7px;
        }

        .sourceList a,
        .sourceList span {
          padding: 6px 9px;
          border-radius: 9px;
          border: 1px solid #e1e6e3;
          background: #fafbfa;
          color: #59625d;
          text-decoration: none;
          font-size: 11px;
        }

        .sourceList a:hover {
          border-color: #bfd0c5;
          color: #1d7741;
        }

        .disclosure {
          margin-top: 14px;
          color: #949c97;
          font-size: 11px;
          line-height: 1.55;
        }

        .stickyComposer {
          position: fixed;
          z-index: 15;
          bottom: 0;
          left: 0;
          right: 0;
          padding: 22px 20px 14px;
          background:
            linear-gradient(
              to top,
              #ffffff 68%,
              rgba(255, 255, 255, 0)
            );
        }

        .stickyComposer > .composerWrap {
          width: min(800px, 100%);
          margin: 0 auto;
        }

        .compact .composer {
          min-height: 62px;
          border-radius: 25px;
        }

        .compact .composer textarea {
          min-height: 42px;
          padding-top: 11px;
        }

        .composerDisclaimer {
          width: min(800px, 100%);
          margin: 7px auto 0;
          color: #a2aaa5;
          text-align: center;
          font-size: 10px;
          line-height: 1.4;
        }

        .thinking {
          height: 28px;
          display: flex;
          align-items: center;
          gap: 5px;
        }

        .thinking span {
          width: 6px;
          height: 6px;
          border-radius: 50%;
          background: #87908a;
          animation: thinking 1.1s infinite ease-in-out;
        }

        .thinking span:nth-child(2) {
          animation-delay: 0.13s;
        }

        .thinking span:nth-child(3) {
          animation-delay: 0.26s;
        }

        .spinner {
          width: 17px;
          height: 17px;
          border-radius: 50%;
          border: 2px solid rgba(255, 255, 255, 0.35);
          border-top-color: white;
          animation: spin 0.8s linear infinite;
        }

        @keyframes thinking {
          0%,
          60%,
          100% {
            transform: translateY(0);
            opacity: 0.45;
          }

          30% {
            transform: translateY(-4px);
            opacity: 1;
          }
        }

        @keyframes spin {
          to {
            transform: rotate(360deg);
          }
        }

        @media (max-width: 700px) {
          .header {
            height: 62px;
            padding: 0 16px;
          }

          .headerRight {
            display: none;
          }

          .headerRight.authEnabled {
            display: flex;
          }

          .headerRight.authEnabled .authControls button {
            padding: 7px 10px;
            font-size: 11px;
          }

          .landing {
            min-height: calc(100vh - 62px);
            padding: 6vh 14px 35px;
          }

          .eyebrow {
            margin-bottom: 17px;
          }

          h1 {
            font-size: clamp(40px, 12vw, 56px);
            letter-spacing: -2.5px;
          }

          .subtitle {
            font-size: 15px;
            line-height: 1.55;
          }

          h2 {
            margin-top: 42px;
            font-size: 23px;
          }

          .composer {
            min-height: 66px;
            border-radius: 24px;
          }

          .composer textarea {
            font-size: 15px;
          }

          .quickPrompts button {
            white-space: normal;
            max-width: 100%;
            min-height: 44px;
            overflow-wrap: anywhere;
          }

          .messageRow {
            padding: 17px 14px;
          }

          .messageRow.user .messageContent {
            max-width: 90%;
          }

          .assistantAvatar {
            width: 29px;
            height: 29px;
            flex-basis: 29px;
          }

          .stickyComposer {
            padding-left: 11px;
            padding-right: 11px;
          }

        }
      `}</style>
    </main>
  );
}

function AuthenticatedHomePage() {
  const { getToken, isLoaded, isSignedIn, userId, sessionId } = useAuth();
  const ready = Boolean(isLoaded && isSignedIn && userId && sessionId);
  return (
    <ChatExperience
      key={ready ? JSON.stringify([userId, sessionId]) : "signed-out"}
      canAsk={ready}
      authLoading={!isLoaded}
      getAuthToken={getToken}
    />
  );
}

export default function HomePage() {
  if (authUiEnabled) return <AuthenticatedHomePage />;
  return <ChatExperience canAsk />;
}
