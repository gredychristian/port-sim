// What the page shows before a game (GDD 7.3): the intro video, then the
// title screen (the Portizen wordmark and Play), then the new game screen
// (site and mode, NewGameScreen.tsx). Store field startStage. The video is
// assets/video/intro.mp4 (served at video/intro.mp4); without the file, or
// when it cannot play, the title screen comes at once. A click, Escape,
// Enter, or Space skips the video. Two icon buttons: sound (on at the
// start; a press mutes it, and the icon shows the muted state) and skip.
// Browsers do not play sound before the first click: the video then starts
// muted, and the sound button turns it on.
import { useEffect, useRef, useState } from 'react';
import { Icon } from '../icons';
import { useGameStore } from '../store';
import { NewGameScreen } from './NewGameScreen';

/** Where the intro video is served (assets/ is Vite's public folder). */
export const INTRO_VIDEO_URL = `${import.meta.env.BASE_URL}video/intro.mp4`;

function toTitle(): void {
  useGameStore.setState({ startStage: 'title' });
}

function IntroVideo() {
  const video = useRef<HTMLVideoElement>(null);
  const [shown, setShown] = useState(false);
  const [muted, setMuted] = useState(false);

  useEffect(() => {
    const v = video.current;
    if (!v) return;
    // With sound if the browser allows it before a click; else muted.
    v.play().catch(() => {
      v.muted = true;
      setMuted(true);
      v.play().catch(toTitle);
    });
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Escape' || e.code === 'Enter' || e.code === 'Space') {
        e.preventDefault();
        toTitle();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className={shown ? 'intro shown' : 'intro'} onClick={toTitle}>
      <video
        ref={video}
        src={INTRO_VIDEO_URL}
        playsInline
        preload="auto"
        onPlaying={() => setShown(true)}
        onEnded={toTitle}
        onError={toTitle}
      />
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
