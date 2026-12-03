import { useEffect, useRef, useState } from 'react';
import './BirthdayPage.css';

const splashPhoto = '/image/birthday/jojo-splash.jpg';

const birthdaySlides = [
  {
    image: '/image/birthday/jojo-birthday.jpg',
    alt: 'Jojo smiling with her birthday gift',
    text: 'Happy 11th Birthday, Jojo! 🎉❤️'
  },
  {
    image: '/image/birthday/jojo-smile.jpg',
    alt: 'Jojo smiling',
    text: 'May this beautiful new chapter bring you greater wisdom, confidence, courage and endless reasons to smile.'
  },
  {
    image: '/image/birthday/jojo-outdoors.jpg',
    alt: 'Jojo enjoying the outdoors',
    text: 'May you continue to grow into a kind, brilliant and purposeful young girl.'
  },
  {
    image: '/image/birthday/jojo-graduation.jpg',
    alt: 'Jojo celebrating her graduation',
    text: 'Keep shining, keep learning and keep thriving!'
  },
  {
    image: '/image/birthday/jojo-adventure.jpg',
    alt: 'Jojo enjoying a day out',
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

    const launchBurst = () => {
      const x = window.innerWidth * (0.08 + Math.random() * 0.84);
      const y = window.innerHeight * (0.06 + Math.random() * 0.84);
      const color = fireworkColors[Math.floor(Math.random() * fireworkColors.length)];
      const particleCount = reducedMotion ? 16 : 36;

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

      if (time - lastBurst > (reducedMotion ? 2600 : 1550)) {
        launchBurst();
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
    frameId = window.requestAnimationFrame(animate);

    return () => {
      window.cancelAnimationFrame(frameId);
      window.removeEventListener('resize', resizeCanvas);
    };
  }, []);

  return <canvas ref={canvasRef} className="birthday-fireworks" aria-hidden="true" />;
}

export default function BirthdayPage() {
  const [hasStarted, setHasStarted] = useState(false);
  const [activeSlide, setActiveSlide] = useState(0);

  useEffect(() => {
    [splashPhoto, ...birthdaySlides.map(({ image }) => image)].forEach((image) => {
      const preload = new Image();
      preload.src = image;
    });
  }, []);

  useEffect(() => {
    if (hasStarted) return undefined;

    const splashTimer = window.setTimeout(() => setHasStarted(true), 5500);
    return () => window.clearTimeout(splashTimer);
  }, [hasStarted]);

  useEffect(() => {
    if (!hasStarted) return undefined;

    const slideInterval = window.setInterval(() => {
      setActiveSlide((currentSlide) => (currentSlide + 1) % birthdaySlides.length);
    }, 5000);

    return () => window.clearInterval(slideInterval);
  }, [hasStarted]);

  const showSlide = (direction) => {
    setActiveSlide((currentSlide) => (
      (currentSlide + direction + birthdaySlides.length) % birthdaySlides.length
    ));
  };

  return (
    <main className="birthday-page">
      {!hasStarted ? (
        <section className="birthday-splash" aria-labelledby="birthday-splash-title">
          <div className="birthday-splash-card">
            <div className="birthday-splash-portrait">
              <img src={splashPhoto} alt="Jojo smiling" />
            </div>
            <span className="birthday-eyebrow">A birthday surprise from Coach Roseline</span>
            <h1 id="birthday-splash-title">For Jojo, with love</h1>
            <p>Your special celebration is ready!</p>
            <div className="birthday-splash-progress" role="presentation">
              <span />
            </div>
            <span className="birthday-splash-hint">Starting your celebration…</span>
            <button type="button" className="birthday-start-button" onClick={() => setHasStarted(true)}>
              Tap to open
              <span aria-hidden="true"> ✨</span>
            </button>
          </div>
        </section>
      ) : (
        <section className="birthday-celebration" aria-label="Jojo's birthday celebration">
          <Fireworks />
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
      )}
    </main>
  );
}
