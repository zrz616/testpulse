package main

import (
	"context"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/zrz616/testpulse/internal/api"
	"github.com/zrz616/testpulse/internal/config"
	"github.com/zrz616/testpulse/internal/scheduler"
	"github.com/zrz616/testpulse/internal/service"
	"github.com/zrz616/testpulse/internal/store"
	"github.com/zrz616/testpulse/internal/webui"
	"github.com/zrz616/testpulse/migrations"
)

func main() {
	cfg := config.Load()

	var st store.Store
	if cfg.DatabaseURL != "" {
		pg, err := store.NewPostgresStore(context.Background(), cfg.DatabaseURL, migrations.InitSQL)
		if err != nil {
			log.Fatalf("postgres init failed: %v", err)
		}
		st = pg
		log.Printf("TestPulse connected to PostgreSQL")
	} else {
		st = store.NewMemoryStore()
		log.Printf("TestPulse running with in-memory store (set TESTPULSE_DATABASE_URL for PostgreSQL)")
	}
	defer st.Close()

	orch := service.NewOrchestrator(cfg, st)
	srv := api.NewServer(st, orch, webui.Handler())

	schedCtx, schedCancel := context.WithCancel(context.Background())
	defer schedCancel()
	sched := scheduler.New(st, orch)
	go sched.Start(schedCtx)

	httpServer := &http.Server{
		Addr:              cfg.Addr,
		Handler:           srv.Routes(),
		ReadHeaderTimeout: 10 * time.Second,
	}

	go func() {
		log.Printf("TestPulse listening on %s (public=%s, executor=%s)", cfg.Addr, cfg.PublicURL, cfg.ExecutorMode)
		if err := httpServer.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatalf("http server error: %v", err)
		}
	}()

	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, syscall.SIGINT, syscall.SIGTERM)
	<-sigCh

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_ = httpServer.Shutdown(ctx)
	log.Printf("TestPulse stopped cleanly")
}
