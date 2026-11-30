package main

import (
	"bufio"
	"context"
	"errors"
	"io"
	"net"
	"testing"
	"time"

	"github.com/pion/stun/v4"
	"github.com/pion/turn/v5"
)

func TestListenAddress(t *testing.T) {
	for _, addr := range []string{"127.0.0.1:18969", "100.64.0.1:18969", "100.127.255.254:18969"} {
		if _, err := listenAddress(addr); err != nil {
			t.Errorf("rejected %s: %v", addr, err)
		}
	}
	for _, addr := range []string{":18969", "0.0.0.0:18969", "localhost:18969", "192.0.2.1:18969", "192.168.1.1:18969", "[::1]:18969", "[::ffff:127.0.0.1]:18969", "100.128.0.1:18969", "127.0.0.1:0"} {
		if _, err := listenAddress(addr); err == nil {
			t.Errorf("accepted %s", addr)
		}
	}
}

func startSeat(t *testing.T) string {
	t.Helper()
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	addr := listener.Addr().String()
	stdin, parent := io.Pipe()
	stdout, ready := io.Pipe()
	done := make(chan error, 1)
	go func() {
		err := serve(listener, "test-password", stdin, ready)
		ready.CloseWithError(err)
		done <- err
	}()
	t.Cleanup(func() {
		parent.Close()
		if err := <-done; err != nil {
			t.Error(err)
		}
		replacement, err := net.Listen("tcp4", addr)
		if err != nil {
			t.Fatalf("listener held after parent EOF: %v", err)
		}
		replacement.Close()
	})
	if line, err := bufio.NewReader(stdout).ReadString('\n'); err != nil || line != "ready\n" {
		t.Fatalf("readiness = %q, %v", line, err)
	}
	return addr
}

func connect(t *testing.T, addr, password string) *turn.Client {
	t.Helper()
	conn, err := net.DialTimeout("tcp4", addr, time.Second)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	client, err := turn.NewClient(&turn.ClientConfig{
		TURNServerAddr: addr, Conn: turn.NewSTUNConn(conn), Username: "seat", Password: password,
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(client.Close)
	if err := client.Listen(); err != nil {
		t.Fatal(err)
	}
	return client
}

func allocate(t *testing.T, client *turn.Client) net.PacketConn {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	conn, err := client.AllocateWithContext(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	ip := conn.LocalAddr().(*net.UDPAddr).IP.String()
	if ip != "192.0.2.1" {
		t.Fatalf("unexpected relay candidate %s", ip)
	}
	return conn
}

func requireTURNError(t *testing.T, err error, code stun.ErrorCode) {
	t.Helper()
	var turnErr *stun.TurnError
	if !errors.As(err, &turnErr) || turnErr.ErrorCodeAttr.Code != code {
		t.Fatalf("expected TURN error %d, got %v", code, err)
	}
}

func TestSeatRelay(t *testing.T) {
	addr := startSeat(t)
	a, b := connect(t, addr, "test-password"), connect(t, addr, "test-password")
	left, right := allocate(t, a), allocate(t, b)
	if err := b.CreatePermission(left.LocalAddr()); err != nil {
		t.Fatal(err)
	}
	exchange := func(src, dst net.PacketConn, message string) {
		t.Helper()
		if _, err := src.WriteTo([]byte(message), dst.LocalAddr()); err != nil {
			t.Fatal(err)
		}
		if err := dst.SetReadDeadline(time.Now().Add(2 * time.Second)); err != nil {
			t.Fatal(err)
		}
		var buf [128]byte
		n, peer, err := dst.ReadFrom(buf[:])
		if err != nil || string(buf[:n]) != message || peer.String() != src.LocalAddr().String() {
			t.Fatalf("received %q from %v, err=%v", buf[:n], peer, err)
		}
	}
	exchange(left, right, "from left")
	exchange(right, left, "from right")

	for _, ip := range []string{"127.0.0.1", "100.64.0.1", "192.0.2.2", "203.0.113.1"} {
		err := a.CreatePermission(&net.UDPAddr{IP: net.ParseIP(ip), Port: 18969})
		requireTURNError(t, err, stun.CodeForbidden)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	_, err := connect(t, addr, "wrong-password").AllocateWithContext(ctx)
	requireTURNError(t, err, stun.CodeUnauthorized)
	_, err = connect(t, addr, "test-password").AllocateTCPWithContext(ctx)
	requireTURNError(t, err, stun.CodeInsufficientCapacity)
}
