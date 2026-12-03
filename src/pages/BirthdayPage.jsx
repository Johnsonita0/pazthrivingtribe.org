import { useEffect, useRef, useState } from 'react';
import './BirthdayPage.css';

const splashPhoto = '/image/birthday/jojo-splash.jpg';
const birthdaySong = '/image/poto/Happy_Birthday_Song_-_Arabic_Version_(mp3.pm).mp3';

const birthdaySlides = [
  {
    image: '/image/birthday/jojo-03.jpeg',
    alt: 'Jojo smiling in a casual photo',
    text: 'Happy 11th Birthday, Jojo! 🎉❤️'
  },
  {
    image: '/image/birthday/jojo-04.jpeg',
    alt: 'Jojo smiling in a floral dress',
    text: 'May this beautiful new chapter bring you'
  },
  {
    image: '/image/birthday/jojo-05.jpeg',
    alt: 'Jojo smiling outdoors',
    text: 'greater wisdom, confidence,'
  },
  {
    image: '/image/birthday/jojo-06.jpeg',
    alt: 'Jojo holding a tennis racket',
    text: 'courage and endless reasons to smile.'
  },
  {
    image: '/image/birthday/jojo-07.jpeg',
    alt: 'Jojo taking a tennis selfie',
    text: 'May you continue to grow into'
  },
  {
    image: '/image/birthday/jojo-08.jpeg',
    alt: 'Jojo smiling at a birthday celebration',
    text: 'a kind, brilliant and'
  },
  {
    image: '/image/birthday/jojo-09.jpeg',
    alt: 'Jojo smiling at the table',
    text: 'purposeful young girl.'
  },
  {
    image: '/image/birthday/jojo-10.jpeg',
    alt: 'Jojo smiling at a theme park',
    text: 'Keep shining,'
  },
  {
    image: '/image/birthday/jojo-12.jpeg',
    alt: 'Jojo celebrating in her graduation gown',
    text: 'keep learning and keep thriving!'
  },
  {
    image: '/image/birthday/jojo-13.jpeg',
    alt: 'Jojo smiling on a day out',
    text: 'Lots of love from Coach Roseline.'
  }
];

const fireworkColors = ['#ffd166', '#ff6b9a', '#8ee3f5', '#ffffff', '#c3a6ff'];

function Fireworks() {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return undefined;

    let frameId;
    let lastBurst = 0;
    let previousTime = 0;
    let particles = [];
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const resizeCanvas = () => {
      const pixelRatio = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = Math.round(window.innerWidth * pixelRatio);
      canvas.height = Math.round(window.innerHeight * pixelRatio);
      context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    };

    const launchBurst = (particleCount) => {
      const x = window.innerWidth * (0.08 + Math.random() * 0.84);
      const y = window.innerHeight * (0.06 + Math.random() * 0.84);
      const color = fireworkColors[Math.floor(Math.random() * fireworkColors.length)];

      for (let index = 0; index < particleCount; index += 1) {
        const angle = (Math.PI * 2 * index) / particleCount + Math.random() * 0.12;
        const speed = 0.8 + Math.random() * 2.2;
        particles.push({
          x,
          y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          age: 0,
          life: 0.9 + Math.random() * 0.55,
          radius: 1 + Math.random() * 1.5,
          color
        });
      }
    };

    const animate = (time) => {
      const delta = Math.min((time - (previousTime || time)) / 1000, 0.04);
      previousTime = time;
      context.clearRect(0, 0, window.innerWidth, window.innerHeight);

      if (time - lastBurst > (reducedMotion ? 1800 : 520)) {
        launchBurst(reducedMotion ? 28 : 70);
        lastBurst = time;
      }

      particles = particles.filter((particle) => particle.age < particle.life);
      particles.forEach((particle) => {
        particle.age += delta;
        particle.x += particle.vx * delta * 60;
        particle.y += particle.vy * delta * 60 + delta * delta * 18;
        particle.vx *= 0.99;
        particle.vy *= 0.99;
        context.globalAlpha = Math.max(0, 1 - particle.age / particle.life);
        context.fillStyle = particle.color;
        context.shadowBlur = 12;
        context.shadowColor = particle.color;
        context.beginPath();
        context.arc(particle.x, particle.y, particle.radius, 0, Math.PI * 2);
        context.fill();
      });

      context.globalAlpha = 1;
      context.shadowBlur = 0;
      frameId = window.requestAnimationFrame(animate);
    };

    resizeCanvas();
    window.addEventListener('resize', resizeCanvas);
    for (let index = 0; index < 5; index += 1) {
      launchBurst(reducedMotion ? 38 : 105);
    }
    frameId = window.requestAnimationFrame(animate);

    return () => {
      window.cancelAnimationFrame(frameId);
      window.removeEventListener('resize', resizeCanvas);
    };
  }, []);

  return <canvas ref={canvasRef} className="birthday-fireworks" aria-hidden="true" />;
}

export default function BirthdayPage() {
  const [hasOpened, setHasOpened] = useState(false);
  const [hasStarted, setHasStarted] = useState(false);
  const [activeSlide, setActiveSlide] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [musicError, setMusicError] = useState('');
  const audioRef = useRef(null);
  const audioContextRef = useRef(null);

  useEffect(() => {
    [splashPhoto, ...birthdaySlides.map(({ image }) => image)].forEach((image) => {
      const preload = new Image();
      preload.src = image;
    });
  }, []);

  useEffect(() => {
    if (!hasOpened || hasStarted) return undefined;

    const splashTimer = window.setTimeout(() => setHasStarted(true), 5500);
    return () => window.clearTimeout(splashTimer);
  }, [hasOpened, hasStarted]);

  useEffect(() => {
    if (!hasStarted) return undefined;

    const slideInterval = window.setInterval(() => {
      setActiveSlide((currentSlide) => (currentSlide + 1) % birthdaySlides.length);
    }, 5000);

    return () => window.clearInterval(slideInterval);
  }, [hasStarted]);

  useEffect(() => {
    if (audioRef.current) audioRef.current.muted = isMuted;
  }, [isMuted]);

  useEffect(() => () => {
    if (audioContextRef.current) {
      audioContextRef.current.close().catch((error) => {
        console.error('Could not close the birthday audio context:', error);
      });
    }
  }, []);

  const playSong = () => {
    const audio = audioRef.current;
    if (!audio) {
      setMusicError('The birthday song is unavailable right now.');
      return;
    }

    const AudioContextConstructor = window.AudioContext || window.webkitAudioContext;
    if (AudioContextConstructor && !audioContextRef.current) {
      const context = new AudioContextConstructor();
      const source = context.createMediaElementSource(audio);
      const gain = context.createGain();
      const compressor = context.createDynamicsCompressor();

      gain.gain.value = 1.7;
      compressor.threshold.value = -3;
      compressor.knee.value = 4;
      compressor.ratio.value = 8;
      source.connect(gain);
      gain.connect(compressor);
      compressor.connect(context.destination);
      audioContextRef.current = context;
    }

    audio.volume = 1;
    const context = audioContextRef.current;
    const resumeContext = context?.state === 'suspended'
      ? context.resume()
      : Promise.resolve();
    const playback = audio.play();

    Promise.all([resumeContext, playback])
      .then(() => setMusicError(''))
      .catch((error) => {
        console.error('Birthday song playback failed:', error);
        setMusicError('The song could not start. Check the audio file and try again.');
      });
  };

  const openBirthday = () => {
    if (hasOpened) return;
    setHasOpened(true);
    playSong();
  };

  const showSlide = (direction) => {
    setActiveSlide((currentSlide) => (
      (currentSlide + direction + birthdaySlides.length) % birthdaySlides.length
    ));
  };

  return (
    <main className="birthday-page">
      <audio ref={audioRef} src={birthdaySong} loop preload="none" />
      {hasOpened && <Fireworks />}
      {hasStarted ? (
        <section className="birthday-celebration" aria-label="Jojo's birthday celebration">
          <div className="birthday-frame">
            <div className="birthday-photo-panel" key={activeSlide}>
              <img
                src={birthdaySlides[activeSlide].image}
                alt={birthdaySlides[activeSlide].alt}
                className="birthday-photo"
              />
              <span className="birthday-photo-badge">Jojo <span aria-hidden="true">✦</span> 11</span>
            </div>

            <div className="birthday-message-panel">
              <span className="birthday-eyebrow">
                <span aria-hidden="true">✦</span> Celebrating you <span aria-hidden="true">✦</span>
              </span>
              <div className="birthday-message" aria-live="polite" aria-atomic="true" key={activeSlide}>
                <span className="birthday-message-sparkle" aria-hidden="true">✦</span>
                <h1>{birthdaySlides[activeSlide].text}</h1>
                <span className="birthday-message-sparkle" aria-hidden="true">✦</span>
              </div>

              <div className="birthday-carousel-controls" aria-label="Birthday message slides">
                <button
                  type="button"
                  className="birthday-arrow"
                  onClick={() => showSlide(-1)}
                  aria-label="Previous birthday message"
                >
                  <span aria-hidden="true">‹</span>
                </button>
                <div className="birthday-slide-dots">
                  {birthdaySlides.map((slide, index) => (
                    <button
                      className={`birthday-slide-dot ${index === activeSlide ? 'active' : ''}`}
                      type="button"
                      key={slide.text}
                      onClick={() => setActiveSlide(index)}
                      aria-label={`Show birthday message ${index + 1}`}
                      aria-current={index === activeSlide ? 'true' : undefined}
                    />
                  ))}
                </div>
                <button
                  type="button"
                  className="birthday-arrow"
                  onClick={() => showSlide(1)}
                  aria-label="Next birthday message"
                >
                  <span aria-hidden="true">›</span>
                </button>
              </div>

              <div className="birthday-slide-progress" aria-hidden="true">
                <span key={activeSlide} />
              </div>
              <span className="birthday-signoff">With lots of love <span aria-hidden="true">♥</span></span>
            </div>
          </div>
        </section>
      ) : (
        <section className="birthday-splash" aria-labelledby="birthday-splash-title">
          <div className={`birthday-splash-card ${hasOpened ? 'is-opening' : ''}`}>
            <div className="birthday-splash-portrait">
              <img src={splashPhoto} alt="Jojo smiling" />
            </div>
            <span className="birthday-eyebrow">A birthday surprise from Coach Roseline</span>
            <h1 id="birthday-splash-title">{hasOpened ? 'Here we go, Jojo!' : 'For Jojo, with love'}</h1>
            <p>{hasOpened ? 'Your birthday celebration is opening…' : 'Your special celebration is ready!'}</p>
            <div className="birthday-splash-progress" role="presentation">
              <span />
            </div>
            <span className="birthday-splash-hint">
              {hasOpened ? 'Getting the celebration ready…' : 'Tap when you are ready'}
            </span>
            <button
              type="button"
              className="birthday-start-button"
              onClick={openBirthday}
              disabled={hasOpened}
            >
              {hasOpened ? 'Opening…' : 'Tap to open'}
            </button>
          </div>
        </section>
      )}
      {hasOpened && (
        <button
          type="button"
          className="birthday-audio-toggle"
          onClick={() => setIsMuted((muted) => !muted)}
          aria-pressed={isMuted}
        >
          {isMuted ? 'Unmute music' : 'Mute music'}
        </button>
      )}
      {musicError && (
        <div className="birthday-audio-error" role="alert">
          <span>{musicError}</span>
          <button type="button" onClick={playSong}>Play music</button>
        </div>
      )}
    </main>
  );
}
