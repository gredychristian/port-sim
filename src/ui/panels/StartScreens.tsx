// What the page shows before a game (GDD 7.3): the intro video, then the
// title screen (the Portizen wordmark and Play), then the new game screen
// (site and mode, NewGameScreen.tsx). Store field startStage. The video is
// assets/video/intro.mp4 (served at video/intro.mp4); without the file, or
// when it cannot play, the title screen comes at once. A click, Escape,
// Enter, or Space skips the video. Two icon buttons: sound (on at the start,
// at INTRO_VOLUME; a press mutes it, and the icon shows the muted state) and
// skip. Browsers do not play sound before the player clicks or presses a key
// on the page: then a "click to start" screen comes first, and that click
// starts the video with its sound on.
import { useEffect, useRef, useState } from 'react';
import { Icon } from '../icons';
import { useGameStore } from '../store';
import { NewGameScreen } from './NewGameScreen';

/** Where the intro video is served (assets/ is Vite's public folder). */
export const INTRO_VIDEO_URL = `${import.meta.env.BASE_URL}video/intro.mp4`;

/** The intro's volume, a share of the video's own (0 to 1). */
export const INTRO_VOLUME = 0.5;

function toTitle(): void {
  useGameStore.setState({ startStage: 'title' });
}

function IntroVideo() {
  const video = useRef<HTMLVideoElement>(null);
  const [shown, setShown] = useState(false);
  const [muted, setMuted] = useState(false);
  // True while the browser waits for a click before it plays sound.
  const [waiting, setWaiting] = useState(false);
  const waitingRef = useRef(false);

  // Plays with sound; called again from the player's click or key.
  const play = () => {
    const v = video.current;
    if (!v) return;
    v.volume = INTRO_VOLUME;
    v.muted = false;
    v.play().then(
      () => {
        waitingRef.current = false;
        setWaiting(false);
      },
      (e: unknown) => {
        // NotAllowedError: no click on the page yet. Anything else: no video.
        if (e instanceof DOMException && e.name === 'NotAllowedError') {
          waitingRef.current = true;
          setWaiting(true);
        } else toTitle();
      },
    );
  };

  useEffect(() => {
    play();
    const onKey = (e: KeyboardEvent) => {
      if (waitingRef.current && e.code !== 'Escape') {
        e.preventDefault();
        play(); // a key press lets the browser play sound too
        return;
      }
      if (e.code === 'Escape' || e.code === 'Enter' || e.code === 'Space') {
        e.preventDefault();
        toTitle();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on mount
  }, []);

  return (
    <div className={shown ? 'intro shown' : 'intro'} onClick={waiting ? play : toTitle}>
      <video
        ref={video}
        src={INTRO_VIDEO_URL}
        playsInline
        preload="auto"
        onPlaying={() => setShown(true)}
        onEnded={toTitle}
        onError={toTitle}
      />
      {waiting ? (
        <div className="intro-start">
          <span className="intro-start-icon">
            <Icon name="play" />
          </span>
          Klik untuk mulai
        </div>
      ) : (
        <div className="intro-buttons">
          <button
            type="button"
            className={muted ? 'intro-button off' : 'intro-button'}
            aria-pressed={!muted}
            aria-label={muted ? 'Nyalakan suara' : 'Matikan suara'}
            title={muted ? 'Nyalakan suara' : 'Matikan suara'}
            onClick={(e) => {
              e.stopPropagation(); // not a skip
              if (video.current) video.current.muted = !muted;
              setMuted(!muted);
            }}
          >
            <Icon name={muted ? 'soundOff' : 'sound'} />
          </button>
          <button
            type="button"
            className="intro-button"
            aria-label="Lewati video"
            title="Lewati video"
            onClick={(e) => {
              e.stopPropagation();
              toTitle();
            }}
          >
            <Icon name="skip" />
          </button>
        </div>
      )}
    </div>
  );
}

function TitleScreen() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Enter') useGameStore.setState({ startStage: 'setup' });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return (
    <div className="title-screen">
      <div className="title-center">
        <h1 className="wordmark">Portizen</h1>
        <p className="title-tagline">Container Terminal Simulator</p>
        <button
          type="button"
          className="title-play"
          autoFocus
          onClick={() => useGameStore.setState({ startStage: 'setup' })}
        >
          <Icon name="play" />
          Play
        </button>
      </div>
      <div className="title-foot">Kode GPL-3.0 · Aset CC BY-NC 4.0</div>
    </div>
  );
}

export function StartScreens() {
  const stage = useGameStore((s) => s.startStage);
  if (stage === 'intro') return <IntroVideo />;
  if (stage === 'title') return <TitleScreen />;
  return <NewGameScreen />;
}
