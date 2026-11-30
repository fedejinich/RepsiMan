package main

import (
	"errors"
	"flag"
	"fmt"
	"net"
	"net/netip"
	"os"
)

func main() {
	listen := flag.String("listen", "127.0.0.1:18972", "explicit loopback or tailnet IPv4 address and TCP port")
	flag.Parse()
	if err := run(*listen, os.Getenv("FRIENDS_TURN_PASSWORD")); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func listenAddress(value string) (netip.AddrPort, error) {
	addr, err := netip.ParseAddrPort(value)
	if err != nil || !addr.Addr().Is4() || addr.Port() == 0 ||
		!(addr.Addr().IsLoopback() || netip.MustParsePrefix("100.64.0.0/10").Contains(addr.Addr())) {
		return netip.AddrPort{}, errors.New("-listen requires a literal loopback or tailnet IPv4 address and a nonzero port")
	}
	return addr, nil
}

func run(listen, password string) error {
	if password == "" {
		return errors.New("FRIENDS_TURN_PASSWORD is required")
	}
	addr, err := listenAddress(listen)
	if err != nil {
		return err
	}
	listener, err := net.ListenTCP("tcp4", net.TCPAddrFromAddrPort(addr))
	if err != nil {
		return err
	}
	defer listener.Close()
	return serve(listener, password, os.Stdin, os.Stdout)
}
